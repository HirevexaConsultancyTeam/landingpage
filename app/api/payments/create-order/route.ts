import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  createCashfreeOrder,
  normalizePhone,
  REGISTRATION_FEE,
} from "@/lib/cashfree";
import { courseAccessBlocked } from "@/lib/access-lock";
import { checkRateLimit } from "@/lib/rateLimit";

const CREATE_ORDER_LIMIT = 10;
const CREATE_ORDER_WINDOW_SECONDS = 10 * 60;
const PENDING_ORDER_REUSE_MS = 15 * 60 * 1000;
const CONCURRENT_INFLIGHT_MS = 10 * 1000;

function getTrustedOrigin(req: NextRequest): string {
  const configured =
    process.env.NEXTAUTH_URL?.trim() || "https://www.hirevexaconsultancy.in";
  let defaultOrigin = "https://www.hirevexaconsultancy.in";
  try {
    defaultOrigin = new URL(configured).origin;
  } catch {
    defaultOrigin = "https://www.hirevexaconsultancy.in";
  }

  const allowedOrigins = new Set<string>([
    defaultOrigin,
    "https://www.hirevexaconsultancy.in",
    "https://hirevexaconsultancy.in",
  ]);
  if (process.env.NODE_ENV !== "production") {
    allowedOrigins.add("http://localhost:3000");
  }

  const reqOrigin = req.headers.get("origin");
  if (reqOrigin) {
    try {
      const parsed = new URL(reqOrigin).origin;
      if (allowedOrigins.has(parsed)) {
        return parsed;
      }
    } catch {
      // Fall back to configured origin on malformed Origin header.
    }
  }

  return defaultOrigin;
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
    }

    const rate = await checkRateLimit(
      `create-order:${session.user.id}`,
      CREATE_ORDER_LIMIT,
      CREATE_ORDER_WINDOW_SECONDS
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { message: "Too many payment attempts. Please try again shortly." },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        }
      );
    }

    const { type, courseId, phone } = await req.json();

    if (type !== "COURSE" && type !== "REGISTRATION") {
      return NextResponse.json(
        { message: "Invalid order type." },
        { status: 400 }
      );
    }

    // While the access lock is on, don't sell courses the buyer couldn't open.
    if (type === "COURSE") {
      const blocked = courseAccessBlocked(session);
      if (blocked) return blocked;
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        email: true,
        mobile: true,
        registrationPaid: true,
        candidate: { select: { firstName: true, lastName: true } },
      },
    });

    if (!user) {
      return NextResponse.json({ message: "User not found." }, { status: 404 });
    }

    const customerPhone = normalizePhone(phone) ?? normalizePhone(user.mobile);
    if (!customerPhone) {
      return NextResponse.json(
        { message: "Please enter a valid 10-digit Indian mobile number." },
        { status: 400 }
      );
    }

    // Persist valid phone on user if they didn't have one yet.
    if (!user.mobile && customerPhone) {
      await prisma.user
        .update({
          where: { id: user.id },
          data: { mobile: customerPhone },
        })
        .catch(() => {
          // Ignore unique mobile conflict; order creation can still proceed.
        });
    }

    let amount: number;
    let resolvedCourseId: string | null = null;
    let returnPath = "/skill-courses";

    if (type === "REGISTRATION") {
      if (user.registrationPaid) {
        return NextResponse.json(
          { message: "Registration fee already paid." },
          { status: 400 }
        );
      }
      amount = REGISTRATION_FEE;
      returnPath = "/payment/registration";
    } else {
      if (!courseId) {
        return NextResponse.json(
          { message: "courseId is required." },
          { status: 400 }
        );
      }
      const course = await prisma.course.findUnique({
        where: { id: courseId, published: true },
        select: { id: true, slug: true, price: true, discount: true },
      });
      if (!course) {
        return NextResponse.json(
          { message: "Course not found." },
          { status: 404 }
        );
      }
      const existing = await prisma.enrollment.findUnique({
        where: { userId_courseId: { userId: session.user.id, courseId } },
      });
      if (existing) {
        return NextResponse.json(
          { message: "Already enrolled." },
          { status: 400 }
        );
      }
      amount = course.price - (course.price * course.discount) / 100;
      resolvedCourseId = course.id;
      returnPath = `/courses/${course.slug}`;
    }

    if (amount <= 0) {
      return NextResponse.json(
        { message: "Invalid amount for a paid order." },
        { status: 400 }
      );
    }

    // Reuse a recent pending order for the same user/target/amount instead of
    // creating duplicate Cashfree orders on retries or double-clicks.
    const now = Date.now();
    const recentPending = await prisma.order.findFirst({
      where: {
        userId: session.user.id,
        type,
        courseId: resolvedCourseId,
        status: "CREATED",
        createdAt: { gte: new Date(now - PENDING_ORDER_REUSE_MS) },
      },
      orderBy: { createdAt: "desc" },
    });

    if (recentPending) {
      const sameAmount =
        Math.round(recentPending.amount * 100) === Math.round(amount * 100);
      if (
        sameAmount &&
        recentPending.cashfreeOrderId &&
        recentPending.paymentSessionId
      ) {
        return NextResponse.json({
          orderId: recentPending.id,
          cashfreeOrderId: recentPending.cashfreeOrderId,
          paymentSessionId: recentPending.paymentSessionId,
          amount: recentPending.amount,
          currency: "INR",
        });
      }

      if (now - recentPending.createdAt.getTime() < CONCURRENT_INFLIGHT_MS) {
        return NextResponse.json(
          { message: "An order is already being initialized. Please wait." },
          { status: 409 }
        );
      }
    }

    const dbOrder = await prisma.order.create({
      data: {
        userId: session.user.id,
        courseId: resolvedCourseId ?? undefined,
        type,
        amount,
        status: "CREATED",
      },
    });

    const origin = getTrustedOrigin(req);
    const customerName = user.candidate
      ? `${user.candidate.firstName} ${user.candidate.lastName ?? ""}`.trim()
      : session.user.name ?? undefined;

    let cfOrder;
    try {
      cfOrder = await createCashfreeOrder({
        orderId: dbOrder.id,
        amount,
        customerId: user.id,
        customerEmail: user.email,
        customerPhone,
        customerName,
        returnUrl: `${origin}${returnPath}?order_id={order_id}`,
        note: type === "REGISTRATION" ? "Registration Fee" : "Course Purchase",
      });
    } catch (cfError) {
      console.error(
        `Cashfree order creation failed for DB order ${dbOrder.id}:`,
        cfError
      );
      await prisma.order
        .update({
          where: { id: dbOrder.id },
          data: { status: "FAILED" },
        })
        .catch(() => {});
      return NextResponse.json(
        { message: "Failed to create order with payment gateway." },
        { status: 502 }
      );
    }

    const updated = await prisma.order.update({
      where: { id: dbOrder.id },
      data: {
        cashfreeOrderId: cfOrder.order_id,
        paymentSessionId: cfOrder.payment_session_id,
      },
    });

    return NextResponse.json({
      orderId: updated.id,
      cashfreeOrderId: cfOrder.order_id,
      paymentSessionId: cfOrder.payment_session_id,
      amount: cfOrder.order_amount,
      currency: cfOrder.order_currency,
    });
  } catch (error) {
    console.error("create-order error:", error);
    return NextResponse.json(
      { message: "Failed to create order." },
      { status: 500 }
    );
  }
}
