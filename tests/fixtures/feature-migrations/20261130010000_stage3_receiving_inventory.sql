-- CreateTable
CREATE TABLE "Goods_Receipts" (
    "grn_id" SERIAL NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "warehouse_id" INTEGER NOT NULL,
    "reference_no" VARCHAR(100) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "created_by" INTEGER NOT NULL,
    "received_by" INTEGER,
    "notes" TEXT,
    "received_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Goods_Receipts_pkey" PRIMARY KEY ("grn_id")
);

-- CreateTable
CREATE TABLE "Goods_Receipt_Items" (
    "grn_item_id" SERIAL NOT NULL,
    "grn_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "lot_id" INTEGER,
    "expected_quantity" INTEGER NOT NULL,
    "received_quantity" INTEGER NOT NULL DEFAULT 0,
    "accepted_quantity" INTEGER NOT NULL DEFAULT 0,
    "rejected_quantity" INTEGER NOT NULL DEFAULT 0,
    "damaged_quantity" INTEGER NOT NULL DEFAULT 0,
    "inspection_complete" BOOLEAN NOT NULL DEFAULT false,
    "inspection_notes" TEXT,
    "damage_reason" TEXT,
    "condition" VARCHAR(30) NOT NULL DEFAULT 'GOOD',
    "approval_id" INTEGER,

    CONSTRAINT "Goods_Receipt_Items_pkey" PRIMARY KEY ("grn_item_id")
);

-- CreateTable
CREATE TABLE "Inventory_Lots" (
    "lot_id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "lot_number" VARCHAR(100) NOT NULL,
    "expiry_date" DATE,

    CONSTRAINT "Inventory_Lots_pkey" PRIMARY KEY ("lot_id")
);

-- CreateTable
CREATE TABLE "Inventory_Balances" (
    "balance_id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "location_id" INTEGER NOT NULL,
    "lot_id" INTEGER,
    "quantity_on_hand" INTEGER NOT NULL DEFAULT 0,
    "quantity_allocated" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Inventory_Balances_pkey" PRIMARY KEY ("balance_id")
);

-- CreateTable
CREATE TABLE "Stock_Movements" (
    "movement_id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "lot_id" INTEGER,
    "from_location_id" INTEGER,
    "to_location_id" INTEGER,
    "quantity" INTEGER NOT NULL,
    "movement_type" VARCHAR(50) NOT NULL,
    "reference_type" VARCHAR(50) NOT NULL,
    "reference_id" INTEGER NOT NULL,
    "created_by" INTEGER NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Stock_Movements_pkey" PRIMARY KEY ("movement_id")
);

-- CreateTable
CREATE TABLE "Putaway_Tasks" (
    "putaway_id" SERIAL NOT NULL,
    "grn_item_id" INTEGER NOT NULL,
    "location_id" INTEGER NOT NULL,
    "assigned_to" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'ASSIGNED',
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "Putaway_Tasks_pkey" PRIMARY KEY ("putaway_id")
);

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
CREATE INDEX "Goods_Receipt_Items_grn_id_idx" ON "Goods_Receipt_Items"("grn_id");

-- CreateIndex
CREATE INDEX "Goods_Receipt_Items_product_id_lot_id_idx" ON "Goods_Receipt_Items"("product_id", "lot_id");

-- CreateIndex
CREATE INDEX "Inventory_Lots_expiry_date_idx" ON "Inventory_Lots"("expiry_date");

-- CreateIndex
CREATE UNIQUE INDEX "Inventory_Lots_product_id_lot_number_key" ON "Inventory_Lots"("product_id", "lot_number");

-- CreateIndex
CREATE UNIQUE INDEX "Inventory_Lots_lot_id_product_id_key" ON "Inventory_Lots"("lot_id", "product_id");

-- CreateIndex
CREATE INDEX "Inventory_Balances_location_id_idx" ON "Inventory_Balances"("location_id");

-- CreateIndex
CREATE INDEX "Inventory_Balances_lot_id_idx" ON "Inventory_Balances"("lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "Inventory_Balances_product_id_location_id_lot_id_key" ON "Inventory_Balances"("product_id", "location_id", "lot_id") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "Stock_Movements_product_id_created_at_idx" ON "Stock_Movements"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "Stock_Movements_reference_type_reference_id_idx" ON "Stock_Movements"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "Stock_Movements_lot_id_idx" ON "Stock_Movements"("lot_id");

-- CreateIndex
CREATE INDEX "Stock_Movements_from_location_id_idx" ON "Stock_Movements"("from_location_id");

-- CreateIndex
CREATE INDEX "Stock_Movements_to_location_id_idx" ON "Stock_Movements"("to_location_id");

-- CreateIndex
CREATE INDEX "Stock_Movements_created_by_idx" ON "Stock_Movements"("created_by");

-- CreateIndex
CREATE INDEX "Putaway_Tasks_grn_item_id_idx" ON "Putaway_Tasks"("grn_item_id");

-- CreateIndex
CREATE INDEX "Putaway_Tasks_assigned_to_status_idx" ON "Putaway_Tasks"("assigned_to", "status");

-- CreateIndex
CREATE INDEX "Putaway_Tasks_location_id_idx" ON "Putaway_Tasks"("location_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_requests_key_key" ON "inventory_requests"("key");

-- CreateIndex
CREATE INDEX "inventory_requests_actor_id_idx" ON "inventory_requests"("actor_id");

-- AddForeignKey
ALTER TABLE "Goods_Receipts" ADD CONSTRAINT "Goods_Receipts_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipts" ADD CONSTRAINT "Goods_Receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "WAREHOUSES"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipts" ADD CONSTRAINT "Goods_Receipts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipts" ADD CONSTRAINT "Goods_Receipts_received_by_fkey" FOREIGN KEY ("received_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_approval_id_fkey" FOREIGN KEY ("approval_id") REFERENCES "approval_requests"("approval_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_grn_id_fkey" FOREIGN KEY ("grn_id") REFERENCES "Goods_Receipts"("grn_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_lot_id_product_id_fkey" FOREIGN KEY ("lot_id", "product_id") REFERENCES "Inventory_Lots"("lot_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory_Lots" ADD CONSTRAINT "Inventory_Lots_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory_Balances" ADD CONSTRAINT "Inventory_Balances_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory_Balances" ADD CONSTRAINT "Inventory_Balances_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory_Balances" ADD CONSTRAINT "Inventory_Balances_lot_id_product_id_fkey" FOREIGN KEY ("lot_id", "product_id") REFERENCES "Inventory_Lots"("lot_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_lot_id_product_id_fkey" FOREIGN KEY ("lot_id", "product_id") REFERENCES "Inventory_Lots"("lot_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_from_location_id_fkey" FOREIGN KEY ("from_location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Putaway_Tasks" ADD CONSTRAINT "Putaway_Tasks_grn_item_id_fkey" FOREIGN KEY ("grn_item_id") REFERENCES "Goods_Receipt_Items"("grn_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Putaway_Tasks" ADD CONSTRAINT "Putaway_Tasks_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Putaway_Tasks" ADD CONSTRAINT "Putaway_Tasks_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_requests" ADD CONSTRAINT "inventory_requests_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
