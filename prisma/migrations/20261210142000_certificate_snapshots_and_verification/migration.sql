-- CreateTable (safe if Certificate was previously pushed via db push)
CREATE TABLE IF NOT EXISTS "Certificate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "studentName" TEXT NOT NULL DEFAULT '',
    "courseTitle" TEXT NOT NULL DEFAULT '',
    "finalScore" INTEGER NOT NULL,
    "completedAt" TIMESTAMP(3),
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked" BOOLEAN NOT NULL DEFAULT false,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,

    CONSTRAINT "Certificate_pkey" PRIMARY KEY ("id")
);

-- AddColumns (safe for existing Certificate tables created before snapshot/revocation fields)
ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "studentName" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "courseTitle" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3);
ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "revoked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "revokedAt" TIMESTAMP(3);
ALTER TABLE "Certificate" ADD COLUMN IF NOT EXISTS "revokedReason" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Certificate_code_key" ON "Certificate"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "Certificate_userId_courseId_key" ON "Certificate"("userId", "courseId");
CREATE INDEX IF NOT EXISTS "Certificate_code_idx" ON "Certificate"("code");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'Certificate_userId_fkey'
    ) THEN
        ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'Certificate_courseId_fkey'
    ) THEN
        ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_courseId_fkey"
            FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
