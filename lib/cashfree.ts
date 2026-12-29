import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { sendEmailAsync } from "@/lib/sendEmail";
import { coursePurchaseEmail, registrationPaidEmail } from "@/lib/emailTemplates";

export const REGISTRATION_FEE = 500;
const CASHFREE_API_VERSION = "2023-08-01";

export function getCashfreeBaseUrl(): string {
  const env = (process.env.CASHFREE_ENV ?? "PRODUCTION").trim().toUpperCase();
  return env === "SANDBOX"
    ? "https://sandbox.cashfree.com/pg"
    : "https://api.cashfree.com/pg";
}

function getCashfreeCredentials() {
  const appId = process.env.CASHFREE_APP_ID?.trim();
  const secretKey = process.env.CASHFREE_SECRET_KEY?.trim();

  if (!appId || !secretKey) {
    throw new Error("CASHFREE_APP_ID and CASHFREE_SECRET_KEY must be configured.");
  }

  return { appId, secretKey };
}

function getCashfreeHeaders(): Record<string, string> {
  const { appId, secretKey } = getCashfreeCredentials();
  return {
    "Content-Type": "application/json",
    "x-api-version": CASHFREE_API_VERSION,
    "x-client-id": appId,
    "x-client-secret": secretKey,
  };
}

/**
 * Normalizes a user-supplied or DB phone string to a 10-digit Indian phone number.
 * Returns null if invalid.
 */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export interface CashfreeOrderResponse {
  cf_order_id?: string | number;
  order_id: string;
  order_status: string;
  payment_session_id: string;
  order_amount: number;
  order_currency: string;
}

export interface CashfreePaymentEntity {
  cf_payment_id?: string | number;
  order_id?: string;
  payment_status?: string;
  payment_amount?: number;
  payment_currency?: string;
}

export async function createCashfreeOrder(params: {
  orderId: string;
  amount: number;
  customerId: string;
  customerEmail: string;
  customerPhone: string;
  customerName?: string;
  returnUrl: string;
  note?: string;
}): Promise<CashfreeOrderResponse> {
  const response = await fetch(`${getCashfreeBaseUrl()}/orders`, {
    method: "POST",
    headers: getCashfreeHeaders(),
    body: JSON.stringify({
      order_id: params.orderId,
      order_amount: Number(params.amount.toFixed(2)),
      order_currency: "INR",
      customer_details: {
        customer_id: params.customerId,
        customer_email: params.customerEmail,
        customer_phone: params.customerPhone,
        ...(params.customerName ? { customer_name: params.customerName } : {}),
      },
      order_meta: {
        return_url: params.returnUrl,
      },
      ...(params.note ? { order_note: params.note } : {}),
    }),
  });

  const data = await response.json();
  if (!response.ok || !data?.payment_session_id) {
    const msg = data?.message || "Cashfree order creation failed.";
    throw new Error(msg);
  }

  return data as CashfreeOrderResponse;
}

export async function fetchCashfreeOrder(
  orderId: string
): Promise<CashfreeOrderResponse> {
  const response = await fetch(
    `${getCashfreeBaseUrl()}/orders/${encodeURIComponent(orderId)}`,
    {
      method: "GET",
      headers: getCashfreeHeaders(),
      cache: "no-store",
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.message || "Could not fetch Cashfree order.");
  }
  return data as CashfreeOrderResponse;
}

export async function fetchCashfreeOrderPayments(
  orderId: string
): Promise<CashfreePaymentEntity[]> {
  const response = await fetch(
    `${getCashfreeBaseUrl()}/orders/${encodeURIComponent(orderId)}/payments`,
    {
      method: "GET",
      headers: getCashfreeHeaders(),
      cache: "no-store",
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.message || "Could not fetch Cashfree payments.");
  }
  return Array.isArray(data) ? (data as CashfreePaymentEntity[]) : [];
}

/**
 * Verifies Cashfree webhook HMAC-SHA256 signature:
 * base64(hmac_sha256(timestamp + rawBody, CASHFREE_SECRET_KEY))
 *
 * Delayed Cashfree webhook retries are allowed; replay protection is enforced
 * via signature verification and idempotent order-state transitions.
 */
export function verifyCashfreeWebhookSignature(
  rawBody: string,
  signature: string,
  timestamp: string
): boolean {
  const secretKey = process.env.CASHFREE_SECRET_KEY?.trim();
  if (!secretKey || !signature || !timestamp) return false;

  const parsedTs = Number(timestamp);
  if (!Number.isFinite(parsedTs) || parsedTs <= 0) return false;

  const expected = crypto
    .createHmac("sha256", secretKey)
    .update(`${timestamp}${rawBody}`)
    .digest("base64");

  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(signature);
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

/**
 * Atomically verifies Cashfree payment details (order ID, INR currency, exact
 * amount in paise, and SUCCESS status), marks the order PAID once, records the
 * Payment row, unlocks registration/enrollment, and sends confirmation email.
 */
export async function fulfillPaidOrder(params: {
  orderId: string;
  cfOrderId: string;
  cfPaymentId?: string | null;
  paymentStatus: string;
  paymentAmount: number;
  paymentCurrency: string;
}): Promise<{
  alreadyProcessed: boolean;
  found: boolean;
  verified: boolean;
  reason?: string;
}> {
  const order = await prisma.order.findUnique({
    where: { id: params.orderId },
    include: { course: { select: { title: true, slug: true } } },
  });

  if (!order) {
    return { alreadyProcessed: false, found: false, verified: false, reason: "Order not found." };
  }

  const expectedCfOrderId = order.cashfreeOrderId ?? order.id;
  if (params.cfOrderId !== expectedCfOrderId) {
    return {
      alreadyProcessed: false,
      found: true,
      verified: false,
      reason: "Cashfree order ID mismatch.",
    };
  }

  if (params.paymentStatus.toUpperCase() !== "SUCCESS") {
    return {
      alreadyProcessed: false,
      found: true,
      verified: false,
      reason: "Payment status is not SUCCESS.",
    };
  }

  if (params.paymentCurrency.toUpperCase() !== "INR") {
    return {
      alreadyProcessed: false,
      found: true,
      verified: false,
      reason: "Payment currency is not INR.",
    };
  }

  const expectedPaise = Math.round(order.amount * 100);
  const paidPaise = Math.round(Number(params.paymentAmount) * 100);
  if (!Number.isFinite(paidPaise) || paidPaise !== expectedPaise) {
    return {
      alreadyProcessed: false,
      found: true,
      verified: false,
      reason: "Payment amount mismatch.",
    };
  }

  if (order.status === "PAID") {
    return { alreadyProcessed: true, found: true, verified: true };
  }

  const didFlip = await prisma.$transaction(async (tx) => {
    const updated = await tx.order.updateMany({
      where: { id: order.id, status: { not: "PAID" } },
      data: { status: "PAID" },
    });

    if (updated.count === 0) {
      return false;
    }

    await tx.payment.upsert({
      where: { orderId: order.id },
      create: {
        orderId: order.id,
        cfPaymentId: params.cfPaymentId ?? null,
        gateway: "CASHFREE",
        amount: order.amount,
        status: "SUCCESS",
        paidAt: new Date(),
      },
      update: {
        cfPaymentId: params.cfPaymentId ?? null,
        gateway: "CASHFREE",
        status: "SUCCESS",
        paidAt: new Date(),
      },
    });

    if (order.type === "REGISTRATION") {
      await tx.user.update({
        where: { id: order.userId },
        data: { registrationPaid: true },
      });
    } else if (order.courseId) {
      await tx.enrollment.upsert({
        where: {
          userId_courseId: { userId: order.userId, courseId: order.courseId },
        },
        create: { userId: order.userId, courseId: order.courseId },
        update: {},
      });
    }

    return true;
  });

  if (!didFlip) {
    return { alreadyProcessed: true, found: true, verified: true };
  }

  const buyer = await prisma.user.findUnique({
    where: { id: order.userId },
    select: { email: true, candidate: { select: { firstName: true } } },
  });

  const name =
    buyer?.candidate?.firstName ?? buyer?.email?.split("@")[0] ?? "there";

  if (buyer?.email) {
    if (order.type === "REGISTRATION") {
      sendEmailAsync({
        to: buyer.email,
        subject: "Registration confirmed — HireVexa",
        html: registrationPaidEmail(name, order.amount),
      });
    } else if (order.course) {
      sendEmailAsync({
        to: buyer.email,
        subject: `You're enrolled in ${order.course.title}`,
        html: coursePurchaseEmail(
          name,
          order.course.title,
          order.amount,
          order.course.slug
        ),
      });
    }
  }

  return { alreadyProcessed: false, found: true, verified: true };
}
