"use client";
import { useEffect, useRef, useState } from "react";
import { load } from "@cashfreepayments/cashfree-js";
import { Loader2, Phone } from "lucide-react";
import { toast } from "sonner";
import axios from "axios";

interface Props {
  type: "COURSE" | "REGISTRATION";
  courseId?: string;
  label: string;
  className?: string;
  userEmail?: string;
  userName?: string;
  onSuccess: () => void;
}

function getCashfreeMode(): "sandbox" | "production" {
  const raw = (process.env.NEXT_PUBLIC_CASHFREE_ENV ?? "production")
    .trim()
    .toLowerCase();
  return raw === "sandbox" ? "sandbox" : "production";
}

export default function CashfreeCheckoutButton({
  type,
  courseId,
  label,
  className,
  onSuccess,
}: Props) {
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const verifiedReturnRef = useRef(false);

  // Handle redirect-based returns (e.g. mobile UPI apps) via ?order_id=...
  useEffect(() => {
    if (verifiedReturnRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const returnedOrderId = params.get("order_id");
    if (!returnedOrderId) return;

    verifiedReturnRef.current = true;
    const timer = setTimeout(() => {
      setLoading(true);
      axios
        .post("/api/payments/verify", { orderId: returnedOrderId })
        .then(() => {
          toast.success("Payment successful!");
          onSuccess();
        })
        .catch((err: unknown) => {
          const msg = axios.isAxiosError(err)
            ? (err.response?.data as { message?: string } | undefined)?.message
            : undefined;
          toast.error(
            msg ||
              "Payment verification pending. Contact support if amount was deducted."
          );
        })
        .finally(() => setLoading(false));
    }, 0);
    return () => clearTimeout(timer);
  }, [onSuccess]);

  async function handlePay() {
    const cleanPhone = phone.replace(/\D/g, "");
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      toast.error("Please enter a valid 10-digit Indian mobile number.");
      return;
    }

    try {
      setLoading(true);

      const cashfree = await load({ mode: getCashfreeMode() });
      if (!cashfree) {
        toast.error("Failed to load Cashfree checkout. Check your connection.");
        return;
      }

      const { data } = await axios.post<{
        orderId: string;
        paymentSessionId: string;
      }>("/api/payments/create-order", {
        type,
        courseId,
        phone: cleanPhone,
      });

      const result = await cashfree.checkout({
        paymentSessionId: data.paymentSessionId,
        redirectTarget: "_modal",
      });

      if (result?.error) {
        toast.error(
          result.error.message || "Payment was cancelled or failed."
        );
        return;
      }

      if (result?.paymentDetails) {
        await axios.post("/api/payments/verify", { orderId: data.orderId });
        toast.success("Payment successful!");
        onSuccess();
      }
    } catch (err: unknown) {
      const msg = axios.isAxiosError(err)
        ? (err.response?.data as { message?: string } | undefined)?.message
        : undefined;
      toast.error(msg ?? "Could not start payment.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3 text-left">
      <div>
        <label className="mb-1 block text-xs font-medium text-gray-600">
          Mobile Number (for Cashfree receipt &amp; UPI)
        </label>
        <div className="flex items-center overflow-hidden rounded-xl border border-gray-300 bg-white focus-within:border-[#FF9900]">
          <span className="flex items-center gap-1 border-r border-gray-200 bg-gray-50 px-3 py-2.5 text-xs font-semibold text-gray-600">
            <Phone size={13} /> +91
          </span>
          <input
            type="tel"
            inputMode="numeric"
            maxLength={10}
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
            placeholder="10-digit mobile number"
            disabled={loading}
            className="w-full px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none disabled:opacity-50"
          />
        </div>
      </div>

      <button
        type="button"
        onClick={handlePay}
        disabled={loading}
        className={className}
      >
        {loading ? (
          <>
            <Loader2 size={14} className="mr-1 inline animate-spin" />{" "}
            Processing...
          </>
        ) : (
          label
        )}
      </button>
    </div>
  );
}
