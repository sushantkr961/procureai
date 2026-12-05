/*
  Warnings:

  - A unique constraint covering the columns `[documentId]` on the table `Quotation` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "PendingActionStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

-- AlterTable
ALTER TABLE "Quotation" ADD COLUMN     "advancePaymentPercent" DOUBLE PRECISION,
ADD COLUMN     "warrantyMonths" INTEGER;

-- CreateTable
CREATE TABLE "PendingAction" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workflowRunId" TEXT,
    "tool" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "preview" JSONB NOT NULL,
    "status" "PendingActionStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PendingAction_organizationId_status_idx" ON "PendingAction"("organizationId", "status");

-- CreateIndex
CREATE INDEX "PendingAction_workflowRunId_idx" ON "PendingAction"("workflowRunId");

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_documentId_key" ON "Quotation"("documentId");

-- AddForeignKey
ALTER TABLE "PendingAction" ADD CONSTRAINT "PendingAction_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
