import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  checkCertificateEligibility,
  generateCertificateCode,
} from "@/lib/certificates";

function formatCertificateResponse(
  cert: {
    id: string;
    userId: string;
    courseId: string;
    code: string;
    studentName: string;
    courseTitle: string;
    finalScore: number;
    completedAt: Date | null;
    issuedAt: Date;
    revoked: boolean;
    revokedAt: Date | null;
    course?: { title: string } | null;
  },
  fallbackName?: string
) {
  return {
    id: cert.id,
    courseId: cert.courseId,
    code: cert.code,
    studentName: cert.studentName || fallbackName || "Student",
    courseTitle: cert.courseTitle || cert.course?.title || "Course",
    finalScore: cert.finalScore,
    completedAt: cert.completedAt ?? cert.issuedAt,
    issuedAt: cert.issuedAt,
    revoked: cert.revoked,
    revokedAt: cert.revokedAt,
    course: {
      title: cert.courseTitle || cert.course?.title || "Course",
    },
  };
}
import crypto from "crypto";
import { courseAccessBlocked } from "@/lib/access-lock";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }

  const [user, certs] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        email: true,
        role: true,
        registrationPaid: true,
        candidate: { select: { firstName: true, lastName: true } },
      },
    }),
    prisma.certificate.findMany({
      where: { userId: session.user.id },
      include: { course: { select: { title: true } } },
      orderBy: { issuedAt: "desc" },
    }),
  ]);

  if (!user) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }
  if (!user.registrationPaid) {
    return NextResponse.json(
      { message: "Complete your registration payment first." },
      { status: 402 }
    );
  }

  const fallbackName = user.candidate
    ? `${user.candidate.firstName} ${user.candidate.lastName ?? ""}`.trim()
    : user.role === "ADMIN"
      ? "Admin"
      : user.email.split("@")[0];

  return NextResponse.json(
    certs.map((c) => formatCertificateResponse(c, fallbackName))
  );
  const blocked = courseAccessBlocked(session);
  if (blocked) return blocked;

  const certs = await prisma.certificate.findMany({
    where: { userId: session.user.id },
    include: { course: { select: { title: true } } },
    orderBy: { issuedAt: "desc" },
  });
  return NextResponse.json(certs);
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }

  let body: { courseId?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { message: "Invalid request body." },
      { status: 400 }
    );
  }

  const courseId =
    typeof body.courseId === "string" ? body.courseId.trim() : "";
  if (!courseId) {
    return NextResponse.json(
      { message: "courseId is required." },
      { status: 400 }
    );
  }
  const blocked = courseAccessBlocked(session);
  if (blocked) return blocked;

  const { courseId } = await req.json();
  if (!courseId) return NextResponse.json({ message: "courseId is required." }, { status: 400 });

  const existing = await prisma.certificate.findUnique({
    where: { userId_courseId: { userId: session.user.id, courseId } },
    include: { course: { select: { title: true } } },
  });

  if (existing?.revoked) {
    return NextResponse.json(
      { message: "This certificate has been revoked." },
      { status: 403 }
    );
  }

  const eligibility = await checkCertificateEligibility(
    session.user.id,
    courseId
  );

  if (!eligibility.eligible) {
    return NextResponse.json(
      {
        message: eligibility.message,
        minProgress: eligibility.minProgress,
        progressPercent: eligibility.progressPercent,
      },
      { status: eligibility.status }
    );
  }

  if (existing) {
    // Backfill snapshot fields only if they were blank on legacy rows.
    const needsBackfill =
      !existing.studentName ||
      !existing.courseTitle ||
      !existing.completedAt;

    if (needsBackfill) {
      const updated = await prisma.certificate.update({
        where: { id: existing.id },
        data: {
          studentName: existing.studentName || eligibility.studentName,
          courseTitle: existing.courseTitle || eligibility.courseTitle,
          completedAt:
            existing.completedAt ?? eligibility.completedAt ?? existing.issuedAt,
        },
        include: { course: { select: { title: true } } },
      });
      return NextResponse.json(formatCertificateResponse(updated), {
        status: 200,
      });
    }

    return NextResponse.json(formatCertificateResponse(existing), {
      status: 200,
    });
  }

  const completedAt = eligibility.completedAt ?? new Date();

  for (let attempt = 0; attempt < 3; attempt++) {
    const code = generateCertificateCode();
    try {
      const created = await prisma.certificate.create({
        data: {
          userId: session.user.id,
          courseId,
          code,
          studentName: eligibility.studentName,
          courseTitle: eligibility.courseTitle,
          finalScore: eligibility.finalScore,
          completedAt,
        },
        include: { course: { select: { title: true } } },
      });

      return NextResponse.json(formatCertificateResponse(created), {
        status: 201,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const raceExisting = await prisma.certificate.findUnique({
          where: { userId_courseId: { userId: session.user.id, courseId } },
          include: { course: { select: { title: true } } },
        });
        if (raceExisting) {
          return NextResponse.json(formatCertificateResponse(raceExisting), {
            status: 200,
          });
        }
        // Code collision: retry with a new random code.
        continue;
      }
      throw error;
    }
  }

  return NextResponse.json(
    { message: "Could not allocate a unique certificate ID. Please try again." },
    { status: 500 }
  );
}
