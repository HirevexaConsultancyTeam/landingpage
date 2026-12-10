import Link from "next/link";
import { ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { verifyCertificateByCode } from "@/lib/certificates";

export const dynamic = "force-dynamic";

function formatPublicDate(date: Date) {
  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

export default async function VerifyCertificatePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const decoded = decodeURIComponent(code || "");
  const result = await verifyCertificateByCode(decoded);

  return (
    <div className="min-h-screen bg-[#0B1930] flex items-center justify-center p-4 md:p-8">
      <div className="w-full max-w-xl rounded-2xl bg-[#FAF8EF] p-3 shadow-2xl md:p-5">
        <div className="border-[3px] border-[#D4AF37] p-2">
          <div className="border border-[#D4AF37] px-5 py-8 text-center md:px-8">
            <p className="text-xs font-bold tracking-[0.2em] text-[#0B1930]">
              HIREVEXA CONSULTANCY
            </p>
            <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-[#A07B23]">
              Official Certificate Verification
            </p>
            <div className="mx-auto my-4 h-px w-2/3 bg-[#D4AF37]" />

            {result.valid ? (
              <>
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100">
                  <ShieldCheck className="h-8 w-8 text-emerald-700" />
                </div>
                <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-emerald-800">
                  Verified &amp; Authentic
                </span>

                <p className="mt-5 text-xs uppercase tracking-wide text-gray-500">
                  Awarded To
                </p>
                <h1 className="mt-1 font-serif text-2xl font-bold text-[#0B1930] md:text-3xl">
                  {result.studentName}
                </h1>

                <p className="mt-4 text-xs uppercase tracking-wide text-gray-500">
                  Course Completed
                </p>
                <h2 className="mt-1 text-lg font-bold text-[#A07B23]">
                  {result.courseTitle}
                </h2>

                <div className="mt-6 grid grid-cols-1 gap-4 rounded-xl border border-[#D4AF37]/40 bg-white/70 p-4 text-left sm:grid-cols-2">
                  <div>
                    <p className="text-[11px] uppercase text-gray-500">
                      Certificate ID
                    </p>
                    <p className="font-mono text-sm font-bold text-[#0B1930]">
                      {result.code}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase text-gray-500">
                      Final Score
                    </p>
                    <p className="text-sm font-bold text-emerald-700">
                      {result.finalScore}%
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase text-gray-500">
                      Completion Date
                    </p>
                    <p className="text-sm font-semibold text-[#0B1930]">
                      {formatPublicDate(result.completedAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase text-gray-500">
                      Issued On
                    </p>
                    <p className="text-sm font-semibold text-[#0B1930]">
                      {formatPublicDate(result.issuedAt)}
                    </p>
                  </div>
                </div>
              </>
            ) : result.status === "REVOKED" ? (
              <>
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100">
                  <ShieldAlert className="h-8 w-8 text-amber-700" />
                </div>
                <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-800">
                  Certificate Revoked
                </span>
                <h1 className="mt-4 text-xl font-bold text-[#0B1930]">
                  Verification Failed
                </h1>
                <p className="mt-2 text-sm text-gray-600">{result.message}</p>
                <p className="mt-4 font-mono text-xs text-gray-500">
                  Certificate ID: {result.code}
                </p>
                {result.revokedAt && (
                  <p className="mt-1 text-xs text-gray-500">
                    Revoked on: {formatPublicDate(result.revokedAt)}
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-red-100">
                  <XCircle className="h-8 w-8 text-red-700" />
                </div>
                <span className="inline-block rounded-full bg-red-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-red-800">
                  Invalid Certificate
                </span>
                <h1 className="mt-4 text-xl font-bold text-[#0B1930]">
                  Certificate Not Found
                </h1>
                <p className="mt-2 text-sm text-gray-600">{result.message}</p>
                {result.code && (
                  <p className="mt-4 break-all font-mono text-xs text-gray-500">
                    Checked ID: {result.code}
                  </p>
                )}
              </>
            )}

            <div className="mt-7">
              <Link
                href="/"
                className="inline-block rounded-xl bg-[#0B1930] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#162b4d]"
              >
                Visit HireVexa Consultancy
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
