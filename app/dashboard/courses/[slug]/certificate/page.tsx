"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import axios from "axios";
import { toast } from "sonner";
import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import {
  Download,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

type Course = {
  id: string;
  title: string;
};

type Certificate = {
  id?: string;
  courseId: string;
  code: string;
  studentName?: string;
  courseTitle?: string;
  finalScore: number;
  issuedAt?: string;
  completedAt?: string;
  revoked?: boolean;
  revokedAt?: string | null;
};

type UserProfileLike = {
  fullName?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
};

const LOGO_PATH = "/logo.png";
const SIGNATURE_PATH = "/hirevexa_signature.png";

function getFullName(user: UserProfileLike | null | undefined): string {
  const fullName =
    user?.fullName ||
    user?.name ||
    [user?.firstName, user?.lastName].filter(Boolean).join(" ");

  return typeof fullName === "string" && fullName.trim()
    ? fullName.trim()
    : "";
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { message?: unknown } | undefined;
    if (typeof data?.message === "string" && data.message.trim()) {
      return data.message;
    }
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

async function imageToDataUrl(path: string): Promise<string> {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Could not load image: ${path}`);
  }

  const blob = await response.blob();

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error(`Could not read image: ${path}`));
    };
    reader.onerror = () => reject(new Error(`Could not read image: ${path}`));
    reader.readAsDataURL(blob);
  });
}

function getPdfImageFormat(dataUrl: string): "JPEG" | "PNG" {
  return dataUrl.startsWith("data:image/jpeg") ||
    dataUrl.startsWith("data:image/jpg")
    ? "JPEG"
    : "PNG";
}

function formatDate(value?: string) {
  if (!value) return "Date not available";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date not available";

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

export default function CertificatePage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug;

  const [course, setCourse] = useState<Course | null>(null);
  const [cert, setCert] = useState<Certificate | null>(null);
  const [studentName, setStudentName] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!slug) return;

    let active = true;

    async function loadData() {
      setLoading(true);
      setError("");

      try {
        const courseResponse = await fetch(
          `/api/courses/${encodeURIComponent(slug)}`
        );

        if (!courseResponse.ok) {
          throw new Error("Course not found.");
        }

        const courseData: Course = await courseResponse.json();
        if (!active) return;
        setCourse(courseData);

        const certificatesResponse = await axios.get<
          Certificate[] | { certificates?: Certificate[] }
        >("/api/certificates");
        const certificates = Array.isArray(certificatesResponse.data)
          ? certificatesResponse.data
          : certificatesResponse.data?.certificates ?? [];

        const existing = certificates.find(
          (item) => item.courseId === courseData.id
        );

        if (active && existing) {
          setCert(existing);
          if (existing.studentName) setStudentName(existing.studentName);
        }

        try {
          const userResponse = await axios.get<{
            user?: UserProfileLike;
          } & UserProfileLike>("/api/auth/session");
          const user = userResponse.data?.user ?? userResponse.data;
          const name = getFullName(user);

          if (active && name) setStudentName(name);
        } catch {
          if (active && existing?.studentName) {
            setStudentName(existing.studentName);
          }
        }
      } catch (err: unknown) {
        if (active) {
          setError(getErrorMessage(err, "Unable to load course information."));
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadData();

    return () => {
      active = false;
    };
  }, [slug]);

  const displayedName =
    cert?.studentName?.trim() || studentName.trim() || "Student Name";
  const displayedCourseTitle =
    cert?.courseTitle?.trim() || course?.title || "Course";
  const completionDate = formatDate(cert?.completedAt ?? cert?.issuedAt);

  useEffect(() => {
    let active = true;

    async function makeQr() {
      if (!cert?.code || cert.revoked) {
        setQrDataUrl("");
        return;
      }

      try {
        const verificationUrl =
          `${window.location.origin}/verify-certificate/${encodeURIComponent(cert.code)}`;

        const dataUrl = await QRCode.toDataURL(verificationUrl, {
          width: 320,
          margin: 1,
          errorCorrectionLevel: "H",
        });

        if (active) setQrDataUrl(dataUrl);
      } catch (err) {
        console.error("QR generation failed:", err);
        if (active) setQrDataUrl("");
      }
    }

    makeQr();

    return () => {
      active = false;
    };
  }, [cert?.code, cert?.revoked]);

  async function generate() {
    if (!course?.id) return;

    setGenerating(true);
    setError("");

    try {
      const response = await axios.post<Certificate>("/api/certificates", {
        courseId: course.id,
      });

      setCert(response.data);

      if (response.data?.studentName) {
        setStudentName(response.data.studentName);
      }

      toast.success("Certificate generated!");
    } catch (err: unknown) {
      const message = getErrorMessage(
        err,
        "Could not generate certificate yet."
      );
      setError(message);
      toast.error(message);
    } finally {
      setGenerating(false);
    }
  }

  async function downloadCertificate() {
    if (!cert || !course || cert.revoked) return;

    if (!cert.code) {
      toast.error("Certificate ID is missing.");
      return;
    }

    setDownloading(true);

    try {
      const verificationUrl =
        `${window.location.origin}/verify-certificate/${encodeURIComponent(cert.code)}`;

      const qrCode = await QRCode.toDataURL(verificationUrl, {
        width: 400,
        margin: 1,
        errorCorrectionLevel: "H",
      });

      const [logoData, signatureData] = await Promise.all([
        imageToDataUrl(LOGO_PATH),
        imageToDataUrl(SIGNATURE_PATH),
      ]);

      const pdf = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: "a4",
      });

      const W = 297;
      const H = 210;
      const name =
        cert.studentName?.trim() || studentName.trim() || "Student Name";
      const courseName = cert.courseTitle?.trim() || course.title || "Course";
      const score = Number(cert.finalScore ?? 0);
      const dateText = formatDate(cert.completedAt ?? cert.issuedAt);

      // Navy background and gold borders.
      pdf.setFillColor(11, 25, 48);
      pdf.rect(0, 0, W, H, "F");

      pdf.setDrawColor(212, 175, 55);
      pdf.setLineWidth(1.5);
      pdf.rect(5, 5, W - 10, H - 10);

      pdf.setLineWidth(0.5);
      pdf.rect(9, 9, W - 18, H - 18);

      // Ivory certificate panel.
      pdf.setFillColor(250, 248, 239);
      pdf.rect(14, 14, W - 28, H - 28, "F");

      // Transparent PNG logo centered at top.
      pdf.addImage(
        logoData,
        getPdfImageFormat(logoData),
        (W - 20) / 2,
        16,
        20,
        20,
        undefined,
        "FAST"
      );

      pdf.setTextColor(11, 25, 48);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(16);
      pdf.text("HIREVEXA CONSULTANCY", W / 2, 42, { align: "center" });

      pdf.setDrawColor(212, 175, 55);
      pdf.setLineWidth(0.8);
      pdf.line(45, 47, 252, 47);

      pdf.setTextColor(160, 123, 35);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(10);
      pdf.text("CERTIFICATE OF COMPLETION", W / 2, 56, { align: "center" });

      pdf.setTextColor(95, 95, 95);
      pdf.setFontSize(9);
      pdf.text("THIS CERTIFICATE IS PROUDLY PRESENTED TO", W / 2, 67, {
        align: "center",
      });

      // Dynamic student name layout to avoid overlap on long names.
      let y = 78;
      pdf.setTextColor(11, 25, 48);
      pdf.setFont("helvetica", "bold");
      let nameFontSize = name.length > 32 ? 21 : 26;
      pdf.setFontSize(nameFontSize);
      let studentLines = pdf.splitTextToSize(name, 210) as string[];
      if (studentLines.length > 2) {
        nameFontSize = 18;
        pdf.setFontSize(nameFontSize);
        studentLines = (pdf.splitTextToSize(name, 220) as string[]).slice(0, 2);
      }
      const nameLineHeight = nameFontSize * 0.42;
      pdf.text(studentLines, W / 2, y, { align: "center" });
      y += studentLines.length * nameLineHeight + 5;

      pdf.setTextColor(90, 90, 90);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(10);
      pdf.text("For successfully completing the course", W / 2, y, {
        align: "center",
      });
      y += 9;

      // Dynamic course title layout to avoid overlap on long course titles.
      pdf.setTextColor(160, 123, 35);
      pdf.setFont("helvetica", "bold");
      let courseFontSize = courseName.length > 48 ? 15 : 18;
      pdf.setFontSize(courseFontSize);
      let courseLines = pdf.splitTextToSize(courseName, 205) as string[];
      if (courseLines.length > 2) {
        courseFontSize = 13.5;
        pdf.setFontSize(courseFontSize);
        courseLines = (pdf.splitTextToSize(courseName, 215) as string[]).slice(
          0,
          2
        );
      }
      const courseLineHeight = courseFontSize * 0.43;
      pdf.text(courseLines, W / 2, y, { align: "center" });
      y += courseLines.length * courseLineHeight + 6;

      // Clamp score & date cleanly above the signature/QR footer.
      const scoreY = Math.min(y, 136);
      pdf.setTextColor(11, 25, 48);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(11);
      pdf.text(`FINAL SCORE: ${score}%`, W / 2, scoreY, { align: "center" });

      pdf.setTextColor(90, 90, 90);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
      pdf.text(`Completion Date: ${dateText}`, W / 2, scoreY + 8, {
        align: "center",
      });

      // Transparent handwritten signature (683x499 aspect ratio preserved).
      pdf.addImage(
        signatureData,
        getPdfImageFormat(signatureData),
        44,
        150,
        24,
        17.5,
        undefined,
        "FAST"
      );
      pdf.setDrawColor(160, 123, 35);
      pdf.line(30, 170, 82, 170);

      pdf.setTextColor(11, 25, 48);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(9);
      pdf.text("Authorized Signatory", 56, 176, { align: "center" });

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(7);
      pdf.text("HireVexa Consultancy", 56, 182, { align: "center" });

      // QR code and certificate ID.
      pdf.addImage(qrCode, "PNG", 239, 148, 25, 25);
      pdf.setFontSize(7);
      pdf.setTextColor(90, 90, 90);
      pdf.text("SCAN TO VERIFY", 251.5, 177, { align: "center" });

      pdf.setFontSize(8);
      pdf.setTextColor(11, 25, 48);
      pdf.text(`Certificate ID: ${cert.code}`, W / 2, 187, {
        align: "center",
      });

      pdf.setFontSize(7);
      pdf.setTextColor(120, 120, 120);
      pdf.text(
        "Verify this certificate through the official HireVexa verification portal.",
        W / 2,
        193,
        { align: "center" }
      );

      const safeName = name.replace(/[^a-z0-9]+/gi, "_");
      pdf.save(`HireVexa_Certificate_${safeName}.pdf`);

      toast.success("Certificate PDF downloaded!");
    } catch (err: unknown) {
      console.error("Certificate PDF error:", err);
      const message = getErrorMessage(err, "Unable to download certificate.");
      toast.error(
        message.includes("Could not load image")
          ? "Logo or signature image missing. Check the public folder."
          : "Unable to download certificate."
      );
    } finally {
      setDownloading(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-[#D4AF37]" />
      </div>
    );
  }

  if (!course) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center p-4">
        <div className="rounded-2xl bg-white p-8 text-center text-red-600">
          {error || "Course not found."}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-900 flex items-center justify-center p-4 md:p-8">
      <div className="w-full max-w-5xl">
        {cert?.revoked ? (
          <div className="mx-auto max-w-lg rounded-2xl bg-white p-10 text-center shadow-2xl">
            <ShieldAlert size={40} className="mx-auto mb-4 text-amber-500" />
            <h1 className="text-xl font-bold text-[#0B1930]">
              Certificate Revoked
            </h1>
            <p className="mt-3 text-sm text-gray-500">
              This certificate ({cert.code}) has been revoked and cannot be
              downloaded.
            </p>
          </div>
        ) : cert ? (
          <>
            <div className="rounded-2xl bg-[#FAF8EF] p-3 shadow-2xl md:p-6">
              <div className="border-[3px] border-[#D4AF37] p-2">
                <div className="border border-[#D4AF37] px-4 py-7 text-center md:px-8 md:py-9">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={LOGO_PATH}
                    alt="HireVexa Consultancy logo"
                    className="mx-auto mb-3 h-16 max-w-[180px] object-contain"
                  />

                  <p className="text-sm font-bold tracking-[0.2em] text-[#0B1930] md:text-lg">
                    HIREVEXA CONSULTANCY
                  </p>

                  <div className="mx-auto my-4 h-px w-2/3 bg-[#D4AF37]" />

                  <h1 className="font-serif text-xl tracking-widest text-[#A07B23] md:text-3xl">
                    CERTIFICATE
                  </h1>

                  <p className="mt-1 text-xs tracking-[0.2em] text-[#0B1930] md:text-sm">
                    OF COMPLETION
                  </p>

                  <p className="mt-7 text-xs text-gray-500">
                    THIS CERTIFICATE IS PROUDLY PRESENTED TO
                  </p>

                  <h2 className="mt-3 break-words font-serif text-2xl font-bold text-[#0B1930] md:text-4xl">
                    {displayedName}
                  </h2>

                  <p className="mt-5 text-sm text-gray-500">
                    For successfully completing the course
                  </p>

                  <h3 className="mt-2 break-words text-xl font-bold text-[#A07B23] md:text-2xl">
                    {displayedCourseTitle}
                  </h3>

                  <div className="mt-7 flex flex-wrap justify-center gap-8">
                    <div>
                      <p className="text-xs text-gray-500">FINAL SCORE</p>
                      <p className="text-xl font-bold text-[#0B1930]">
                        {cert.finalScore}%
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-gray-500">COMPLETION DATE</p>
                      <p className="mt-1 text-sm font-semibold text-[#0B1930]">
                        {completionDate}
                      </p>
                    </div>
                  </div>

                  <div className="mt-8 grid grid-cols-1 items-end gap-6 sm:grid-cols-3">
                    <div className="text-center">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={SIGNATURE_PATH}
                        alt="Authorized signatory signature"
                        className="mx-auto h-12 w-36 object-contain"
                      />
                      <div className="mx-auto max-w-[180px] border-t border-[#D4AF37] pt-2">
                        <p className="text-sm font-semibold text-[#0B1930]">
                          Authorized Signatory
                        </p>
                        <p className="text-xs text-gray-500">
                          HireVexa Consultancy
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col items-center">
                      {qrDataUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={qrDataUrl}
                          alt="Certificate verification QR code"
                          className="h-20 w-20"
                        />
                      ) : (
                        <div className="flex h-20 w-20 items-center justify-center bg-white text-xs text-gray-400">
                          QR loading...
                        </div>
                      )}
                      <p className="mt-1 text-[10px] text-gray-500">
                        SCAN TO VERIFY
                      </p>
                    </div>

                    <div className="text-center">
                      <div className="mx-auto max-w-[180px] border-t border-[#D4AF37] pt-2">
                        <p className="text-sm font-semibold text-[#0B1930]">
                          Certificate ID
                        </p>
                        <p className="break-all text-xs text-gray-500">
                          {cert.code}
                        </p>
                      </div>
                    </div>
                  </div>

                  <p className="mt-6 text-xs text-gray-400">
                    Digitally verifiable certificate issued by HireVexa Consultancy
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-7 flex justify-center">
              <button
                type="button"
                onClick={downloadCertificate}
                disabled={downloading}
                className="flex items-center gap-3 rounded-xl bg-[#D4AF37] px-8 py-4 font-bold text-[#0B1930] shadow-lg transition hover:bg-[#E5C158] disabled:opacity-50"
              >
                {downloading ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Download size={20} />
                )}
                {downloading
                  ? "Preparing Certificate..."
                  : "Download Certificate PDF"}
              </button>
            </div>

            <div className="mt-5 flex items-center justify-center gap-2 text-xs text-gray-400">
              <ShieldCheck size={16} className="text-[#D4AF37]" />
              Digitally Verifiable Certificate
            </div>
          </>
        ) : (
          <div className="mx-auto max-w-lg rounded-2xl bg-white p-10 text-center shadow-2xl">
            <Lock size={40} className="mx-auto mb-4 text-gray-400" />

            <h1 className="text-xl font-bold text-[#0B1930]">
              Certificate Not Yet Available
            </h1>

            <p className="mt-3 text-sm text-gray-500">
              Complete the required course progress and pass every module quiz
              to unlock your certificate.
            </p>

            {error && (
              <p className="mt-4 text-sm text-red-500">{error}</p>
            )}

            <button
              type="button"
              onClick={generate}
              disabled={generating}
              className="mt-6 rounded-xl bg-[#D4AF37] px-7 py-3 font-bold text-[#0B1930] disabled:opacity-50"
            >
              {generating ? "Checking..." : "Try Generate Certificate"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
