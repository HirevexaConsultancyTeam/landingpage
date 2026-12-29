import { NextResponse } from "next/server";
import { getPublicStats } from "@/lib/stats";

export const revalidate = 300; // 5 min cache

export async function GET() {
  const stats = await getPublicStats();
  return NextResponse.json(stats);
}
