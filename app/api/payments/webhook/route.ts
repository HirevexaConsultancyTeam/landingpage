import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  fulfillPaidOrder,
  verifyCashfreeWebhookSignature,
} from "@/lib/cashfree";

export async function POST(req: NextRequest) {
  if (!process.env.CASHFREE_SECRET_KEY) {
    console.error("CASHFREE_SECRET_KEY is not set — webhook rejected.");
    return NextResponse.json({ message: "Not configured." }, { status: 500 });
  }

  const rawBody = await req.text();
  const signature = req.headers.get("x-webhook-signature");
  const timestamp = req.headers.get("x-webhook-timestamp");

  if (!signature || !timestamp) {
    return NextResponse.json(
      { message: "Missing webhook signature headers." },
      { status: 400 }
    );
  }

  if (!verifyCashfreeWebhookSignature(rawBody, signature, timestamp)) {
    console.warn("Cashfree webhook signature mismatch — ignoring.");
    return NextResponse.json({ message: "Invalid signature." }, { status: 400 });
  }

  let event: {
    type?: string;
    data?: {
      order?: {
        order_id?: string;
        order_amount?: number;
        order_currency?: string;
      };
      payment?: {
        cf_payment_id?: string | number;
        payment_status?: string;
        payment_amount?: number;
        payment_currency?: string;
      };
    };
  };

  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ message: "Bad JSON." }, { status: 400 });
  }

  const orderId = event.data?.order?.order_id;
  if (!orderId) {
    return NextResponse.json({ received: true });
  }

  try {
    const order = await prisma.order.findFirst({
      where: {
        OR: [{ id: orderId }, { cashfreeOrderId: orderId }],
      },
      select: { id: true, status: true, cashfreeOrderId: true },
    });

    if (!order) {
      console.warn(`Webhook for unknown Cashfree order ${orderId}`);
      return NextResponse.json({ received: true });
    }

    if (event.type === "PAYMENT_FAILED_WEBHOOK") {
      if (order.status === "CREATED") {
        await prisma.order.update({
          where: { id: order.id },
          data: { status: "FAILED" },
        });
      }
      return NextResponse.json({ received: true });
    }

    if (
      event.type !== "PAYMENT_SUCCESS_WEBHOOK" ||
      event.data?.payment?.payment_status !== "SUCCESS"
    ) {
      return NextResponse.json({ received: true });
    }

    const cfPaymentId = event.data?.payment?.cf_payment_id
      ? String(event.data.payment.cf_payment_id)
      : null;

    const paymentAmount = Number(
      event.data?.payment?.payment_amount ?? event.data?.order?.order_amount
    );
    const paymentCurrency =
      event.data?.payment?.payment_currency ??
      event.data?.order?.order_currency ??
      "";

    const result = await fulfillPaidOrder({
      orderId: order.id,
      cfOrderId: orderId,
      cfPaymentId,
      paymentStatus: event.data.payment.payment_status,
      paymentAmount,
      paymentCurrency,
    });

    if (!result.verified) {
      console.warn(
        `Cashfree webhook rejected for order ${order.id}: ${result.reason}`
      );
      return NextResponse.json(
        { message: result.reason ?? "Payment verification mismatch." },
        { status: 400 }
      );
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Cashfree webhook processing error:", error);
    return NextResponse.json(
      { message: "Processing failed." },
      { status: 500 }
    );
  }
}
