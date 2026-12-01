-- CreateTable
CREATE TABLE "Inventory_Lots" (
    "lot_id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "lot_number" VARCHAR(100) NOT NULL,
    "expiry_date" DATE,

    CONSTRAINT "Inventory_Lots_pkey" PRIMARY KEY ("lot_id")
);

-- CreateTable
CREATE TABLE "Goods_Receipts" (
    "goods_receipt_id" SERIAL NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "received_by" INTEGER NOT NULL,
    "reference_no" VARCHAR(100),
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "received_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Goods_Receipts_pkey" PRIMARY KEY ("goods_receipt_id")
);

-- CreateTable
CREATE TABLE "Goods_Receipt_Items" (
    "grn_item_id" SERIAL NOT NULL,
    "grn_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "lot_id" INTEGER,
    "received_quantity" INTEGER NOT NULL,

    CONSTRAINT "Goods_Receipt_Items_pkey" PRIMARY KEY ("grn_item_id")
);

-- CreateTable
CREATE TABLE "Putaway_Tasks" (
    "putaway_id" SERIAL NOT NULL,
    "grn_item_id" INTEGER NOT NULL,
    "location_id" INTEGER NOT NULL,
    "assigned_to" INTEGER,
    "quantity" INTEGER NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "Putaway_Tasks_pkey" PRIMARY KEY ("putaway_id")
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
    "from_location_id" INTEGER,
    "to_location_id" INTEGER,
    "quantity" INTEGER NOT NULL,
    "movement_type" VARCHAR(50) NOT NULL,
    "reference_type" VARCHAR(50),
    "reference_id" INTEGER,
    "created_by" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Stock_Movements_pkey" PRIMARY KEY ("movement_id")
);

-- CreateIndex
CREATE INDEX "Inventory_Lots_expiry_date_idx" ON "Inventory_Lots"("expiry_date");

-- CreateIndex
CREATE UNIQUE INDEX "Inventory_Lots_product_id_lot_number_key" ON "Inventory_Lots"("product_id", "lot_number");

-- CreateIndex
CREATE INDEX "Goods_Receipts_owner_id_idx" ON "Goods_Receipts"("owner_id");

-- CreateIndex
CREATE INDEX "Goods_Receipts_received_by_idx" ON "Goods_Receipts"("received_by");

-- CreateIndex
CREATE INDEX "Goods_Receipts_reference_no_idx" ON "Goods_Receipts"("reference_no");

-- CreateIndex
CREATE INDEX "Goods_Receipts_status_idx" ON "Goods_Receipts"("status");

-- CreateIndex
CREATE INDEX "Goods_Receipt_Items_grn_id_idx" ON "Goods_Receipt_Items"("grn_id");

-- CreateIndex
CREATE INDEX "Goods_Receipt_Items_product_id_idx" ON "Goods_Receipt_Items"("product_id");

-- CreateIndex
CREATE INDEX "Goods_Receipt_Items_lot_id_idx" ON "Goods_Receipt_Items"("lot_id");

-- CreateIndex
CREATE INDEX "Putaway_Tasks_grn_item_id_idx" ON "Putaway_Tasks"("grn_item_id");

-- CreateIndex
CREATE INDEX "Putaway_Tasks_location_id_idx" ON "Putaway_Tasks"("location_id");

-- CreateIndex
CREATE INDEX "Putaway_Tasks_assigned_to_idx" ON "Putaway_Tasks"("assigned_to");

-- CreateIndex
CREATE INDEX "Putaway_Tasks_status_idx" ON "Putaway_Tasks"("status");

-- CreateIndex
CREATE INDEX "Inventory_Balances_location_id_idx" ON "Inventory_Balances"("location_id");

-- CreateIndex
CREATE INDEX "Inventory_Balances_lot_id_idx" ON "Inventory_Balances"("lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "Inventory_Balances_product_id_location_id_lot_id_key" ON "Inventory_Balances"("product_id", "location_id", "lot_id");

-- CreateIndex
CREATE INDEX "Stock_Movements_product_id_idx" ON "Stock_Movements"("product_id");

-- CreateIndex
CREATE INDEX "Stock_Movements_from_location_id_idx" ON "Stock_Movements"("from_location_id");

-- CreateIndex
CREATE INDEX "Stock_Movements_to_location_id_idx" ON "Stock_Movements"("to_location_id");

-- CreateIndex
CREATE INDEX "Stock_Movements_movement_type_idx" ON "Stock_Movements"("movement_type");

-- CreateIndex
CREATE INDEX "Stock_Movements_reference_type_reference_id_idx" ON "Stock_Movements"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "Stock_Movements_created_by_idx" ON "Stock_Movements"("created_by");

-- CreateIndex
CREATE INDEX "Stock_Movements_created_at_idx" ON "Stock_Movements"("created_at");

-- AddForeignKey
ALTER TABLE "Inventory_Lots" ADD CONSTRAINT "Inventory_Lots_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipts" ADD CONSTRAINT "Goods_Receipts_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipts" ADD CONSTRAINT "Goods_Receipts_received_by_fkey" FOREIGN KEY ("received_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_grn_id_fkey" FOREIGN KEY ("grn_id") REFERENCES "Goods_Receipts"("goods_receipt_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goods_Receipt_Items" ADD CONSTRAINT "Goods_Receipt_Items_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "Inventory_Lots"("lot_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Putaway_Tasks" ADD CONSTRAINT "Putaway_Tasks_grn_item_id_fkey" FOREIGN KEY ("grn_item_id") REFERENCES "Goods_Receipt_Items"("grn_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Putaway_Tasks" ADD CONSTRAINT "Putaway_Tasks_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Putaway_Tasks" ADD CONSTRAINT "Putaway_Tasks_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory_Balances" ADD CONSTRAINT "Inventory_Balances_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory_Balances" ADD CONSTRAINT "Inventory_Balances_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inventory_Balances" ADD CONSTRAINT "Inventory_Balances_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "Inventory_Lots"("lot_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_from_location_id_fkey" FOREIGN KEY ("from_location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stock_Movements" ADD CONSTRAINT "Stock_Movements_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
