import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  fetchCashfreeOrder,
  fetchCashfreeOrderPayments,
  fulfillPaidOrder,
} from "@/lib/cashfree";

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
    }

    const userId = session.user.id;
    const { orderId } = await req.json();

    if (!orderId || typeof orderId !== "string") {
      return NextResponse.json(
        { message: "Missing orderId." },
        { status: 400 }
      );
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        userId: true,
        amount: true,
        status: true,
        cashfreeOrderId: true,
      },
    });

    if (!order || order.userId !== userId) {
      return NextResponse.json({ message: "Order not found." }, { status: 404 });
    }

    if (order.status === "PAID") {
      return NextResponse.json({ success: true, alreadyProcessed: true });
    }

    const cfOrderId = order.cashfreeOrderId ?? order.id;
    const [cfOrder, payments] = await Promise.all([
      fetchCashfreeOrder(cfOrderId),
      fetchCashfreeOrderPayments(cfOrderId),
    ]);

    if (cfOrder.order_status !== "PAID") {
      return NextResponse.json(
        { message: "Payment is not completed yet." },
        { status: 400 }
      );
    }

    const expectedPaise = Math.round(order.amount * 100);
    const successPayment = payments.find(
      (p) =>
        p.payment_status === "SUCCESS" &&
        (!p.order_id || p.order_id === cfOrderId) &&
        (p.payment_currency ?? cfOrder.order_currency).toUpperCase() === "INR" &&
        Math.round(Number(p.payment_amount ?? cfOrder.order_amount) * 100) ===
          expectedPaise
    );

    if (!successPayment) {
      return NextResponse.json(
        { message: "Verified successful payment not found for this order." },
        { status: 400 }
      );
    }

    const cfPaymentId = successPayment.cf_payment_id
      ? String(successPayment.cf_payment_id)
      : null;

    const result = await fulfillPaidOrder({
      orderId: order.id,
      cfOrderId,
      cfPaymentId,
      paymentStatus: successPayment.payment_status ?? "FAILED",
      paymentAmount: Number(
        successPayment.payment_amount ?? cfOrder.order_amount
      ),
      paymentCurrency: successPayment.payment_currency ?? cfOrder.order_currency,
    });

    if (!result.verified) {
      return NextResponse.json(
        { message: result.reason ?? "Payment verification failed." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      alreadyProcessed: result.alreadyProcessed,
    });
  } catch (error) {
    console.error("verify error:", error);
    return NextResponse.json(
      { message: "Verification failed." },
      { status: 500 }
    );
  }
}
