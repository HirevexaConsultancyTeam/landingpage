-- Safe non-destructive Cashfree columns on Order & Payment
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "cashfreeOrderId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "paymentSessionId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Order_cashfreeOrderId_key" ON "Order"("cashfreeOrderId");

ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "cfPaymentId" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "gateway" TEXT NOT NULL DEFAULT 'CASHFREE';
CREATE UNIQUE INDEX IF NOT EXISTS "Payment_cfPaymentId_key" ON "Payment"("cfPaymentId");
