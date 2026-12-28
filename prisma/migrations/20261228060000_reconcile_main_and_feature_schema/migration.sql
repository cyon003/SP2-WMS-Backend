DO $reconcile$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'Goods_Receipt_Items'
          AND column_name = 'approval_id'
    ) THEN
-- DropForeignKey
ALTER TABLE "Goods_Receipt_Items" DROP CONSTRAINT "Goods_Receipt_Items_grn_id_fkey";

-- DropForeignKey
ALTER TABLE "auth_sessions" DROP CONSTRAINT IF EXISTS "auth_sessions_user_id_fkey";

-- DropForeignKey
ALTER TABLE "refresh_credentials" DROP CONSTRAINT IF EXISTS "refresh_credentials_session_id_fkey";

-- DropIndex
DROP INDEX IF EXISTS "auth_rate_limits_locked_until_idx";

-- DropIndex
DROP INDEX IF EXISTS "auth_rate_limits_scope_subject_hash_key";

-- DropIndex
DROP INDEX IF EXISTS "auth_sessions_access_token_hash_key";

-- DropIndex
DROP INDEX IF EXISTS "auth_sessions_expires_at_idx";

-- DropIndex
DROP INDEX IF EXISTS "auth_sessions_user_id_revoked_at_idx";

-- DropIndex
DROP INDEX IF EXISTS "refresh_credentials_expires_at_idx";

-- DropIndex
DROP INDEX IF EXISTS "refresh_credentials_session_id_idx";

-- DropIndex
DROP INDEX IF EXISTS "refresh_credentials_token_hash_key";

-- AlterTable
ALTER TABLE "Goods_Receipt_Items" ADD COLUMN     "approval_id" INTEGER,
ALTER COLUMN "received_quantity" SET DEFAULT 0,
ALTER COLUMN "expected_quantity" DROP DEFAULT,
ALTER COLUMN "condition" SET NOT NULL,
ALTER COLUMN "condition" SET DEFAULT 'GOOD',
ALTER COLUMN "condition" SET DATA TYPE VARCHAR(30);

-- AlterTable
ALTER TABLE "Goods_Receipts" ADD COLUMN     "completed_at" TIMESTAMP(3),
ADD COLUMN     "created_by" INTEGER NOT NULL,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "warehouse_id" INTEGER NOT NULL,
ALTER COLUMN "received_by" DROP NOT NULL,
ALTER COLUMN "reference_no" SET NOT NULL;

-- AlterTable
ALTER TABLE "Product_Owners" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Products" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Putaway_Tasks" ALTER COLUMN "assigned_to" SET NOT NULL,
ALTER COLUMN "status" SET DEFAULT 'ASSIGNED';

-- AlterTable
ALTER TABLE "STORAGE_LOCATIONS" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Stock_Movements" ADD COLUMN     "lot_id" INTEGER,
ADD COLUMN     "reason" TEXT,
ALTER COLUMN "reference_type" SET NOT NULL,
ALTER COLUMN "reference_id" SET NOT NULL;

-- AlterTable
ALTER TABLE "Users" ADD COLUMN     "legacy_id" TEXT,
ADD COLUMN     "legacy_role" TEXT,
ADD COLUMN     "legacy_updated_at" TIMESTAMP(3),
ADD COLUMN     "owner_id" INTEGER,
ALTER COLUMN "password_hash" DROP NOT NULL;

-- AlterTable
ALTER TABLE "WAREHOUSES" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "WAREHOUSE_ZONES" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "audit_logs" ALTER COLUMN "user_id" DROP NOT NULL;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'auth_sessions'
          AND column_name = 'access_token_hash'
    ) THEN
        ALTER TABLE "auth_rate_limits" DROP CONSTRAINT "auth_rate_limits_pkey",
        DROP COLUMN "failed_attempts",
        DROP COLUMN "locked_until",
        DROP COLUMN "rate_limit_id",
        DROP COLUMN "scope",
        DROP COLUMN "subject_hash",
        DROP COLUMN "updated_at",
        DROP COLUMN "window_started_at",
        ADD COLUMN     "count" INTEGER NOT NULL,
        ADD COLUMN     "key" VARCHAR(64) NOT NULL,
        ADD COLUMN     "resetsAt" TIMESTAMP(3) NOT NULL,
        ADD CONSTRAINT "auth_rate_limits_pkey" PRIMARY KEY ("key");

        ALTER TABLE "auth_sessions" DROP CONSTRAINT "auth_sessions_pkey",
        DROP COLUMN "access_expires_at",
        DROP COLUMN "access_token_hash",
        DROP COLUMN "created_at",
        DROP COLUMN "expires_at",
        DROP COLUMN "last_used_at",
        DROP COLUMN "revoked_at",
        DROP COLUMN "session_id",
        DROP COLUMN "user_id",
        ADD COLUMN     "accessExpiresAt" TIMESTAMP(3) NOT NULL,
        ADD COLUMN     "accessHash" VARCHAR(64) NOT NULL,
        ADD COLUMN     "channel" VARCHAR(10) NOT NULL,
        ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ADD COLUMN     "expiresAt" TIMESTAMP(3) NOT NULL,
        ADD COLUMN     "id" TEXT NOT NULL,
        ADD COLUMN     "idleExpiresAt" TIMESTAMP(3) NOT NULL,
        ADD COLUMN     "idleSeconds" INTEGER NOT NULL,
        ADD COLUMN     "revokedAt" TIMESTAMP(3),
        ADD COLUMN     "userId" INTEGER NOT NULL,
        ADD CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id");

        ALTER TABLE "refresh_credentials" DROP CONSTRAINT "refresh_credentials_pkey",
        DROP COLUMN "consumed_at",
        DROP COLUMN "created_at",
        DROP COLUMN "expires_at",
        DROP COLUMN "refresh_credential_id",
        DROP COLUMN "session_id",
        DROP COLUMN "token_hash",
        ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ADD COLUMN     "hash" VARCHAR(64) NOT NULL,
        ADD COLUMN     "sessionId" TEXT NOT NULL,
        ADD COLUMN     "usedAt" TIMESTAMP(3),
        ADD CONSTRAINT "refresh_credentials_pkey" PRIMARY KEY ("hash");
    END IF;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "inventory_requests" (
    "id" SERIAL NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "actor_id" INTEGER NOT NULL,
    "operation" VARCHAR(50) NOT NULL,
    "payload_hash" VARCHAR(64) NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "password_resets" (
    "hash" VARCHAR(64) NOT NULL,
    "userId" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_resets_pkey" PRIMARY KEY ("hash")
);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_requests_key_key" ON "inventory_requests"("key");

-- CreateIndex
CREATE INDEX "inventory_requests_actor_id_idx" ON "inventory_requests"("actor_id");

-- CreateIndex
CREATE INDEX "password_resets_userId_idx" ON "password_resets"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Goods_Receipt_Items_approval_id_key" ON "Goods_Receipt_Items"("approval_id");

-- CreateIndex
CREATE INDEX "Goods_Receipt_Items_product_id_lot_id_idx" ON "Goods_Receipt_Items"("product_id", "lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "Goods_Receipts_reference_no_key" ON "Goods_Receipts"("reference_no");

-- CreateIndex
CREATE INDEX "Goods_Receipts_owner_id_status_idx" ON "Goods_Receipts"("owner_id", "status");

-- CreateIndex
CREATE INDEX "Goods_Receipts_received_by_status_idx" ON "Goods_Receipts"("received_by", "status");

-- CreateIndex
CREATE INDEX "Goods_Receipts_warehouse_id_created_at_idx" ON "Goods_Receipts"("warehouse_id", "created_at");

-- CreateIndex
CREATE INDEX "Putaway_Tasks_assigned_to_status_idx" ON "Putaway_Tasks"("assigned_to", "status");

-- CreateIndex
CREATE INDEX "Stock_Movements_product_id_created_at_idx" ON "Stock_Movements"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "Stock_Movements_lot_id_idx" ON "Stock_Movements"("lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "Users_legacy_id_key" ON "Users"("legacy_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_sessions_accessHash_key" ON "auth_sessions"("accessHash");

-- CreateIndex
CREATE INDEX "auth_sessions_userId_revokedAt_idx" ON "auth_sessions"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "refresh_credentials_sessionId_idx" ON "refresh_credentials"("sessionId");

-- AddForeignKey
ALTER TABLE "Users" ADD CONSTRAINT "Users_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipts" ADD CONSTRAINT "Goods_Receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "WAREHOUSES"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipts" ADD CONSTRAINT "Goods_Receipts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_approval_id_fkey" FOREIGN KEY ("approval_id") REFERENCES "approval_requests"("approval_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_grn_id_fkey" FOREIGN KEY ("grn_id") REFERENCES "Goods_Receipts"("goods_receipt_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_lot_id_product_id_fkey" FOREIGN KEY ("lot_id", "product_id") REFERENCES "Inventory_Lots"("lot_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_requests" ADD CONSTRAINT "inventory_requests_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_credentials" ADD CONSTRAINT "refresh_credentials_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "auth_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;


    END IF;
END $reconcile$;
