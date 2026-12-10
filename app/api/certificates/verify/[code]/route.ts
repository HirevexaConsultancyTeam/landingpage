import { NextRequest, NextResponse } from "next/server";
import { verifyCertificateByCode } from "@/lib/certificates";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;
  const decoded = decodeURIComponent(code || "");
  const result = await verifyCertificateByCode(decoded);

  if (!result.valid) {
    const status = result.status === "REVOKED" ? 410 : 404;
    return NextResponse.json(result, { status });
  }

  return NextResponse.json(result, { status: 200 });
}
