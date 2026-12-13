import crypto from "crypto";
import { prisma } from "@/lib/prisma";

const DEFAULT_MIN_PROGRESS = 80;

/**
 * Returns the configurable minimum course lesson-completion percentage (1-100).
 * Reads CERTIFICATE_MIN_PROGRESS from environment, defaulting to 80.
 */
export function getCertificateMinProgress(): number {
  const raw = process.env.CERTIFICATE_MIN_PROGRESS;
  if (!raw) return DEFAULT_MIN_PROGRESS;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
    return DEFAULT_MIN_PROGRESS;
  }
  return Math.round(parsed);
}

export interface QuizAttemptSummary {
  score: number;
  passed: boolean;
  submittedAt?: Date | null;
  createdAt?: Date;
}

export interface ModuleEligibilityInput {
  id: string;
  title: string;
  lessonIds: string[];
  hasQuiz: boolean;
  quizAttempts: QuizAttemptSummary[];
}

export interface EligibilityInput {
  authenticated: boolean;
  registrationPaid: boolean;
  coursePublished: boolean;
  enrolled: boolean;
  modules: ModuleEligibilityInput[];
  completedLessonIds: Set<string>;
  minProgress?: number;
}

export interface EligibilityResult {
  eligible: boolean;
  status: number;
  message: string;
  minProgress: number;
  progressPercent: number;
  completedLessons: number;
  totalLessons: number;
  finalScore: number;
}

/**
 * Pure, authoritative eligibility evaluator shared by certificate issuance
 * and course-player unlock state.
 */
export function evaluateCertificateEligibility(
  input: EligibilityInput
): EligibilityResult {
  const minProgress = input.minProgress ?? getCertificateMinProgress();
  const allLessonIds = input.modules.flatMap((m) => m.lessonIds);
  const totalLessons = allLessonIds.length;
  const completedLessons = allLessonIds.filter((id) =>
    input.completedLessonIds.has(id)
  ).length;
  const progressPercent =
    totalLessons > 0 ? Math.round((completedLessons / totalLessons) * 100) : 0;

  const fail = (status: number, message: string): EligibilityResult => ({
    eligible: false,
    status,
    message,
    minProgress,
    progressPercent,
    completedLessons,
    totalLessons,
    finalScore: 0,
  });

  if (!input.authenticated) {
    return fail(401, "Unauthorized.");
  }
  if (!input.coursePublished) {
    return fail(404, "Course not found.");
  }
  if (!input.registrationPaid) {
    return fail(402, "Complete your registration payment first.");
  }
  if (!input.enrolled) {
    return fail(403, "Not enrolled.");
  }
  if (input.modules.length === 0 || totalLessons === 0) {
    return fail(400, "Course has no lessons yet.");
  }
  if (progressPercent < minProgress) {
    return fail(
      400,
      `Complete at least ${minProgress}% of lessons first (currently ${progressPercent}%).`
    );
  }

  const passedScores: number[] = [];
  for (const mod of input.modules) {
    if (!mod.hasQuiz) continue;
    const passedAttempts = mod.quizAttempts.filter((a) => a.passed);
    if (passedAttempts.length === 0) {
      return fail(400, `Pass the quiz for "${mod.title}" first.`);
    }
    const bestPassedScore = Math.max(...passedAttempts.map((a) => a.score));
    passedScores.push(bestPassedScore);
  }

  const finalScore =
    passedScores.length > 0
      ? Math.round(
          passedScores.reduce((sum, score) => sum + score, 0) /
            passedScores.length
        )
      : 100;

  return {
    eligible: true,
    status: 200,
    message: "Eligible for certificate.",
    minProgress,
    progressPercent,
    completedLessons,
    totalLessons,
    finalScore,
  };
}

export interface ServerEligibilityContext extends EligibilityResult {
  studentName: string;
  courseTitle: string;
  completedAt: Date | null;
}

function resolveStudentName(user: {
  email: string;
  role: string;
  candidate: { firstName: string; lastName: string } | null;
} | null): string {
  if (!user) return "";
  if (user.candidate) {
    const full = `${user.candidate.firstName} ${user.candidate.lastName ?? ""}`.trim();
    if (full) return full;
  }
  if (user.role === "ADMIN") return "Admin";
  return user.email.split("@")[0] || "Student";
}

/**
 * Loads authoritative DB records for (userId, courseId) and evaluates
 * certificate eligibility using evaluateCertificateEligibility().
 */
export async function checkCertificateEligibility(
  userId: string,
  courseId: string
): Promise<ServerEligibilityContext> {
  const [user, course, enrollment] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        registrationPaid: true,
        candidate: { select: { firstName: true, lastName: true } },
      },
    }),
    prisma.course.findUnique({
      where: { id: courseId },
      select: {
        id: true,
        title: true,
        published: true,
        modules: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            title: true,
            lessons: { select: { id: true } },
            quiz: {
              select: {
                id: true,
                attempts: {
                  where: { userId },
                  select: {
                    score: true,
                    passed: true,
                    submittedAt: true,
                    createdAt: true,
                  },
                },
              },
            },
          },
        },
      },
    }),
    prisma.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
      select: { id: true, completedAt: true },
    }),
  ]);

  const allLessonIds = (course?.modules ?? []).flatMap((m) =>
    m.lessons.map((l) => l.id)
  );

  const isAdmin = user?.role === "ADMIN";

  if (isAdmin && user && course && course.published) {
    return {
      eligible: true,
      status: 200,
      message: "Admin preview certificate.",
      minProgress: getCertificateMinProgress(),
      progressPercent: 100,
      completedLessons: allLessonIds.length,
      totalLessons: allLessonIds.length,
      finalScore: 100,
      studentName: resolveStudentName(user),
      courseTitle: course.title,
      completedAt: new Date(),
    };
  }

  const completedRows =
    user && course && allLessonIds.length > 0
      ? await prisma.lessonProgress.findMany({
          where: {
            userId,
            completed: true,
            lessonId: { in: allLessonIds },
          },
          select: { lessonId: true, completedAt: true },
        })
      : [];

  const result = evaluateCertificateEligibility({
    authenticated: Boolean(user),
    registrationPaid: Boolean(user?.registrationPaid),
    coursePublished: Boolean(course?.published),
    enrolled: Boolean(enrollment),
    modules: (course?.modules ?? []).map((m) => ({
      id: m.id,
      title: m.title,
      lessonIds: m.lessons.map((l) => l.id),
      hasQuiz: Boolean(m.quiz),
      quizAttempts: m.quiz?.attempts ?? [],
    })),
    completedLessonIds: new Set(completedRows.map((r) => r.lessonId)),
  });

  const activityTimestamps: number[] = [];
  if (enrollment?.completedAt) {
    activityTimestamps.push(enrollment.completedAt.getTime());
  }
  for (const row of completedRows) {
    if (row.completedAt) activityTimestamps.push(row.completedAt.getTime());
  }
  for (const mod of course?.modules ?? []) {
    for (const attempt of mod.quiz?.attempts ?? []) {
      if (attempt.passed) {
        const dt = attempt.submittedAt ?? attempt.createdAt;
        if (dt) activityTimestamps.push(dt.getTime());
      }
    }
  }

  const latestCompletedAt =
    enrollment?.completedAt ??
    (activityTimestamps.length > 0
      ? new Date(Math.max(...activityTimestamps))
      : null);

  return {
    ...result,
    studentName: resolveStudentName(user),
    courseTitle: course?.title ?? "",
    completedAt: latestCompletedAt,
  };
}

export function generateCertificateCode(): string {
  return `HV-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
}

export type CertificateVerificationResult =
  | {
      valid: true;
      status: "VALID";
      code: string;
      studentName: string;
      courseTitle: string;
      finalScore: number;
      completedAt: Date;
      issuedAt: Date;
    }
  | {
      valid: false;
      status: "REVOKED";
      code: string;
      revokedAt: Date | null;
      message: string;
    }
  | {
      valid: false;
      status: "INVALID";
      code: string;
      message: string;
    };

/**
 * Public certificate lookup used by both /verify-certificate/[code] and
 * /api/certificates/verify/[code]. Returns only safe, non-sensitive data.
 */
export async function verifyCertificateByCode(
  rawCode: string
): Promise<CertificateVerificationResult> {
  const normalized = rawCode.trim().toUpperCase();
  if (!/^HV-[A-F0-9]{6,20}$/.test(normalized)) {
    return {
      valid: false,
      status: "INVALID",
      code: normalized,
      message: "Invalid or unknown certificate ID.",
    };
  }

  const cert = await prisma.certificate.findUnique({
    where: { code: normalized },
    select: {
      code: true,
      studentName: true,
      courseTitle: true,
      finalScore: true,
      completedAt: true,
      issuedAt: true,
      revoked: true,
      revokedAt: true,
      course: { select: { title: true } },
      user: {
        select: {
          role: true,
          candidate: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });

  if (!cert) {
    return {
      valid: false,
      status: "INVALID",
      code: normalized,
      message: "Certificate not found.",
    };
  }

  if (cert.revoked) {
    return {
      valid: false,
      status: "REVOKED",
      code: cert.code,
      revokedAt: cert.revokedAt,
      message: "This certificate has been revoked and is no longer valid.",
    };
  }

  const candidateName = cert.user.candidate
    ? `${cert.user.candidate.firstName} ${cert.user.candidate.lastName ?? ""}`.trim()
    : cert.user.role === "ADMIN"
      ? "Admin"
      : "";

  return {
    valid: true,
    status: "VALID",
    code: cert.code,
    studentName: cert.studentName || candidateName || "Verified Student",
    courseTitle: cert.courseTitle || cert.course.title,
    finalScore: cert.finalScore,
    completedAt: cert.completedAt ?? cert.issuedAt,
    issuedAt: cert.issuedAt,
  };
}
