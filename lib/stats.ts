import { prisma } from "@/lib/prisma";

export interface PublicStats {
  candidatesRegistered: number;
  activeJobs: number;
  hiringPartners: number;
  placementRate: number;
}

export async function getPublicStats(): Promise<PublicStats> {
  try {
    const [
      candidatesRegistered,
      activeJobs,
      hiringPartners,
      totalApplications,
      placedApplications,
    ] = await Promise.all([
      prisma.candidate.count(),
      prisma.job.count({ where: { isActive: true } }),
      prisma.job
        .findMany({ select: { company: true }, distinct: ["company"] })
        .then((r) => r.length),
      prisma.application.count(),
      prisma.application.count({ where: { status: "PLACED" } }),
    ]);

    const placementRate =
      totalApplications > 0
        ? Math.round((placedApplications / totalApplications) * 100)
        : 0;

    return {
      candidatesRegistered,
      activeJobs,
      hiringPartners,
      placementRate,
    };
  } catch (error) {
    console.error("public stats error:", error);
    return {
      candidatesRegistered: 0,
      activeJobs: 0,
      hiringPartners: 0,
      placementRate: 0,
    };
  }
}
