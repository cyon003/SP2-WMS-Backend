-- Main-first history. Existing main migrations are immutable.
-- Explicit transaction: a failed preflight or constraint leaves no partial DDL.
BEGIN;
-- Lock the source tables for the duration of the upgrade to exclude concurrent writes.
LOCK TABLE "Users", "Goods_Receipts", "Goods_Receipt_Items", "Inventory_Balances", "Stock_Movements", "Putaway_Tasks" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM "Goods_Receipts") OR EXISTS (SELECT 1 FROM "Goods_Receipt_Items")
 OR EXISTS (SELECT 1 FROM "Inventory_Balances") OR EXISTS (SELECT 1 FROM "Stock_Movements")
 OR EXISTS (SELECT 1 FROM "Putaway_Tasks") THEN
  RAISE EXCEPTION 'MAIN_OPERATIONAL_DATA_REQUIRES_MAPPING: preserve this database; use a separately reviewed side-by-side transition for warehouse/creator/inspection/lot/ledger data.';
 END IF;
 IF EXISTS (SELECT 1 FROM "Users" WHERE email <> lower(trim(email))) THEN
  RAISE EXCEPTION 'ACCOUNT_NORMALIZATION_REQUIRES_REVIEW: existing emails will not be rewritten automatically.';
 END IF;
END $$;
-- DropForeignKey
ALTER TABLE "Goods_Receipt_Items" DROP CONSTRAINT "Goods_Receipt_Items_grn_id_fkey";

-- DropForeignKey
ALTER TABLE "Goods_Receipt_Items" DROP CONSTRAINT "Goods_Receipt_Items_lot_id_fkey";

-- DropForeignKey
ALTER TABLE "Inventory_Balances" DROP CONSTRAINT "Inventory_Balances_lot_id_fkey";

-- AlterTable
ALTER TABLE "Users" ADD COLUMN     "legacy_id" TEXT,
ADD COLUMN     "legacy_role" TEXT,
ADD COLUMN     "legacy_updated_at" TIMESTAMP(3),
ADD COLUMN     "owner_id" INTEGER,
ALTER COLUMN "password_hash" DROP NOT NULL;

-- AlterTable
ALTER TABLE "audit_logs" ALTER COLUMN "user_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Product_Owners" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Goods_Receipts" ADD COLUMN     "completed_at" TIMESTAMP(3),
ADD COLUMN     "created_by" INTEGER NOT NULL,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "warehouse_id" INTEGER NOT NULL,
ALTER COLUMN "received_by" DROP NOT NULL,
ALTER COLUMN "reference_no" SET NOT NULL;

-- AlterTable
ALTER TABLE "Goods_Receipt_Items" ADD COLUMN     "accepted_quantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "approval_id" INTEGER,
ADD COLUMN     "condition" VARCHAR(30) NOT NULL DEFAULT 'GOOD',
ADD COLUMN     "damage_reason" TEXT,
ADD COLUMN     "damaged_quantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "expected_quantity" INTEGER NOT NULL,
ADD COLUMN     "inspection_complete" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "inspection_notes" TEXT,
ADD COLUMN     "rejected_quantity" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "received_quantity" SET DEFAULT 0;

-- AlterTable
ALTER TABLE "Putaway_Tasks" ALTER COLUMN "assigned_to" SET NOT NULL,
ALTER COLUMN "status" SET DEFAULT 'ASSIGNED';

-- AlterTable
ALTER TABLE "Stock_Movements" ADD COLUMN     "lot_id" INTEGER,
ADD COLUMN     "reason" TEXT,
ALTER COLUMN "reference_type" SET NOT NULL,
ALTER COLUMN "reference_id" SET NOT NULL;

-- CreateTable
CREATE TABLE "inventory_requests" (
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
CREATE TABLE "auth_sessions" (
    "id" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "channel" VARCHAR(10) NOT NULL,
    "accessHash" VARCHAR(64) NOT NULL,
    "accessExpiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "idleExpiresAt" TIMESTAMP(3) NOT NULL,
    "idleSeconds" INTEGER NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_credentials" (
    "hash" VARCHAR(64) NOT NULL,
    "sessionId" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_credentials_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "password_resets" (
    "hash" VARCHAR(64) NOT NULL,
    "userId" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_resets_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "auth_rate_limits" (
    "key" VARCHAR(64) NOT NULL,
    "count" INTEGER NOT NULL,
    "resetsAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_rate_limits_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_requests_key_key" ON "inventory_requests"("key");

-- CreateIndex
CREATE INDEX "inventory_requests_actor_id_idx" ON "inventory_requests"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_sessions_accessHash_key" ON "auth_sessions"("accessHash");

-- CreateIndex
CREATE INDEX "auth_sessions_userId_revokedAt_idx" ON "auth_sessions"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "refresh_credentials_sessionId_idx" ON "refresh_credentials"("sessionId");

-- CreateIndex
CREATE INDEX "password_resets_userId_idx" ON "password_resets"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Users_legacy_id_key" ON "Users"("legacy_id");

-- CreateIndex
CREATE UNIQUE INDEX "Inventory_Lots_lot_id_product_id_key" ON "Inventory_Lots"("lot_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "Goods_Receipts_reference_no_key" ON "Goods_Receipts"("reference_no");

-- CreateIndex
CREATE INDEX "Goods_Receipts_owner_id_status_idx" ON "Goods_Receipts"("owner_id", "status");

-- CreateIndex
CREATE INDEX "Goods_Receipts_received_by_status_idx" ON "Goods_Receipts"("received_by", "status");

-- CreateIndex
CREATE INDEX "Goods_Receipts_warehouse_id_created_at_idx" ON "Goods_Receipts"("warehouse_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "Goods_Receipt_Items_approval_id_key" ON "Goods_Receipt_Items"("approval_id");

-- CreateIndex
CREATE INDEX "Goods_Receipt_Items_product_id_lot_id_idx" ON "Goods_Receipt_Items"("product_id", "lot_id");

-- CreateIndex
CREATE INDEX "Putaway_Tasks_assigned_to_status_idx" ON "Putaway_Tasks"("assigned_to", "status");

-- CreateIndex
CREATE INDEX "Stock_Movements_product_id_created_at_idx" ON "Stock_Movements"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "Stock_Movements_lot_id_idx" ON "Stock_Movements"("lot_id");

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
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_lot_id_product_id_fkey" FOREIGN KEY ("lot_id", "product_id") REFERENCES "Inventory_Lots"("lot_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory_Balances" ADD CONSTRAINT "Inventory_Balances_lot_id_product_id_fkey" FOREIGN KEY ("lot_id", "product_id") REFERENCES "Inventory_Lots"("lot_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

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


-- Strengthen the main unique index; the preflight guarantees no inventory rows are discarded.
DROP INDEX "Inventory_Balances_product_id_location_id_lot_id_key";
CREATE UNIQUE INDEX "Inventory_Balances_product_id_location_id_lot_id_key"
 ON "Inventory_Balances" (product_id, location_id, lot_id) NULLS NOT DISTINCT;
-- Stage 3 integrity extensions (review rationale in docs/STAGE3.md).
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT receipt_item_quantities CHECK (
 expected_quantity > 0 AND received_quantity >= 0 AND accepted_quantity >= 0
 AND rejected_quantity >= 0 AND damaged_quantity >= 0
 AND received_quantity = accepted_quantity + rejected_quantity + damaged_quantity
 AND (damaged_quantity = 0 OR COALESCE(length(trim(damage_reason)),0) > 0));
ALTER TABLE "Inventory_Balances" ADD CONSTRAINT balance_quantities CHECK (
 quantity_on_hand >= 0 AND quantity_allocated >= 0 AND quantity_allocated <= quantity_on_hand);
ALTER TABLE "Putaway_Tasks" ADD CONSTRAINT putaway_quantity CHECK (quantity > 0);
ALTER TABLE "Putaway_Tasks" ADD CONSTRAINT putaway_status CHECK (
 status IN ('ASSIGNED', 'COMPLETED') AND (status = 'COMPLETED') = (completed_at IS NOT NULL));
ALTER TABLE "Goods_Receipts" ADD CONSTRAINT receipt_status CHECK (status IN (
 'DRAFT','PENDING','ASSIGNED','RECEIVING','AWAITING_APPROVAL','READY_FOR_PUTAWAY','PUTAWAY_IN_PROGRESS','COMPLETED','CANCELLED'));
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT inspection_condition CHECK (condition IN ('GOOD','WRONG_BATCH','EXPIRED','INCORRECT_PRODUCT'));
ALTER TABLE "Stock_Movements" ADD CONSTRAINT movement_quantity CHECK (quantity > 0);
ALTER TABLE "Stock_Movements" ADD CONSTRAINT movement_locations CHECK (
 (movement_type = 'RECEIVING' AND from_location_id IS NULL AND to_location_id IS NULL) OR
 (movement_type IN ('PUTAWAY','ADJUSTMENT_IN') AND from_location_id IS NULL AND to_location_id IS NOT NULL) OR
 (movement_type = 'ADJUSTMENT_OUT' AND from_location_id IS NOT NULL AND to_location_id IS NULL) OR
 (movement_type = 'TRANSFER' AND from_location_id IS NOT NULL AND to_location_id IS NOT NULL AND from_location_id <> to_location_id));

CREATE FUNCTION stage3_immutable_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Stock movements are append-only' USING ERRCODE = '23514'; END;
$$;
CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON "Stock_Movements"
 FOR EACH ROW EXECUTE FUNCTION stage3_immutable_movement();

-- Every on-hand balance must match its append-only movement ledger at commit.
CREATE FUNCTION stage3_check_balance(p integer, l integer, b integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE stored bigint; ledger bigint;
BEGIN
 SELECT COALESCE(SUM(quantity_on_hand),0) INTO stored FROM "Inventory_Balances"
 WHERE product_id=p AND location_id=l AND lot_id IS NOT DISTINCT FROM b;
 SELECT COALESCE(SUM(CASE WHEN to_location_id=l THEN quantity ELSE 0 END -
 CASE WHEN from_location_id=l THEN quantity ELSE 0 END),0) INTO ledger FROM "Stock_Movements"
 WHERE product_id=p AND lot_id IS NOT DISTINCT FROM b;
 IF stored <> ledger THEN RAISE EXCEPTION 'Inventory balance requires matching stock movements' USING ERRCODE='23514'; END IF;
END;
$$;
CREATE FUNCTION stage3_balance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN PERFORM stage3_check_balance(OLD.product_id,OLD.location_id,OLD.lot_id); END IF;
 IF TG_OP <> 'DELETE' THEN PERFORM stage3_check_balance(NEW.product_id,NEW.location_id,NEW.lot_id); END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER audited_balance AFTER INSERT OR UPDATE OR DELETE ON "Inventory_Balances"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stage3_balance_guard();
CREATE FUNCTION stage3_movement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.from_location_id IS NOT NULL THEN PERFORM stage3_check_balance(NEW.product_id,NEW.from_location_id,NEW.lot_id); END IF;
 IF NEW.to_location_id IS NOT NULL THEN PERFORM stage3_check_balance(NEW.product_id,NEW.to_location_id,NEW.lot_id); END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER balanced_movement AFTER INSERT ON "Stock_Movements"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stage3_movement_guard();

-- Fail safely if normalization would collide; do not merge accounts automatically.
CREATE UNIQUE INDEX "Users_normalized_email_key" ON "Users" (lower(trim(email)));
-- Existing non-normalized addresses fail validation; never silently rewrite account records.
ALTER TABLE "Users" ADD CONSTRAINT "Users_normalized_email_check" CHECK (email = lower(trim(email)));
ALTER TABLE auth_sessions ADD CONSTRAINT auth_session_channel CHECK (channel IN ('WEB','ANDROID'));
CREATE FUNCTION protect_security_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Audit history is append-only'; END;
$$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION protect_security_audit();

COMMIT;
