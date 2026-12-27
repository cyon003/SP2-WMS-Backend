CREATE TYPE "inbound_request_status" AS ENUM (
    'DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED',
    'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'
);

CREATE TABLE "inbound_requests" (
    "id" SERIAL NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "submitted_by_id" INTEGER NOT NULL,
    "warehouse_id" INTEGER NOT NULL,
    "request_number" TEXT NOT NULL,
    "status" "inbound_request_status" NOT NULL DEFAULT 'DRAFT',
    "requested_arrival_date" DATE NOT NULL,
    "rejection_reason" TEXT,
    "submitted_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inbound_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inbound_request_items" (
    "id" SERIAL NOT NULL,
    "inbound_request_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "expected_quantity" INTEGER NOT NULL,
    CONSTRAINT "inbound_request_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inbound_attachments" (
    "id" SERIAL NOT NULL,
    "inbound_request_id" INTEGER NOT NULL,
    "file_name" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "uploaded_by_id" INTEGER NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inbound_attachments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inbound_request_history" (
    "id" SERIAL NOT NULL,
    "inbound_request_id" INTEGER NOT NULL,
    "previous_status" "inbound_request_status" NOT NULL,
    "new_status" "inbound_request_status" NOT NULL,
    "note" TEXT,
    "changed_by_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inbound_request_history_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Goods_Receipts" ADD COLUMN "inbound_request_id" INTEGER;
ALTER TABLE "Goods_Receipt_Items" ADD COLUMN "inbound_request_item_id" INTEGER;
ALTER TABLE "approval_requests"
    ADD COLUMN "inbound_request_id" INTEGER,
    ADD COLUMN "goods_receipt_item_id" INTEGER;

CREATE UNIQUE INDEX "inbound_requests_request_number_key" ON "inbound_requests"("request_number");
CREATE INDEX "inbound_requests_owner_id_idx" ON "inbound_requests"("owner_id");
CREATE INDEX "inbound_requests_submitted_by_id_idx" ON "inbound_requests"("submitted_by_id");
CREATE INDEX "inbound_requests_warehouse_id_idx" ON "inbound_requests"("warehouse_id");
CREATE INDEX "inbound_requests_cancelled_by_id_idx" ON "inbound_requests"("cancelled_by_id");
CREATE INDEX "inbound_requests_status_idx" ON "inbound_requests"("status");
CREATE INDEX "inbound_request_items_inbound_request_id_idx" ON "inbound_request_items"("inbound_request_id");
CREATE INDEX "inbound_request_items_product_id_idx" ON "inbound_request_items"("product_id");
CREATE INDEX "inbound_attachments_inbound_request_id_idx" ON "inbound_attachments"("inbound_request_id");
CREATE INDEX "inbound_attachments_uploaded_by_id_idx" ON "inbound_attachments"("uploaded_by_id");
CREATE INDEX "inbound_request_history_inbound_request_id_idx" ON "inbound_request_history"("inbound_request_id");
CREATE INDEX "inbound_request_history_changed_by_id_idx" ON "inbound_request_history"("changed_by_id");
CREATE INDEX "inbound_request_history_created_at_idx" ON "inbound_request_history"("created_at");
CREATE INDEX "Goods_Receipts_inbound_request_id_idx" ON "Goods_Receipts"("inbound_request_id");
CREATE INDEX "Goods_Receipt_Items_inbound_request_item_id_idx" ON "Goods_Receipt_Items"("inbound_request_item_id");
CREATE INDEX "approval_requests_inbound_request_id_idx" ON "approval_requests"("inbound_request_id");
CREATE INDEX "approval_requests_goods_receipt_item_id_idx" ON "approval_requests"("goods_receipt_item_id");

CREATE UNIQUE INDEX "approval_requests_one_pending_inbound_target_key"
    ON "approval_requests"("inbound_request_id")
    WHERE "status" = 'PENDING' AND "inbound_request_id" IS NOT NULL;
CREATE UNIQUE INDEX "approval_requests_one_pending_receipt_item_target_key"
    ON "approval_requests"("goods_receipt_item_id")
    WHERE "status" = 'PENDING' AND "goods_receipt_item_id" IS NOT NULL;

ALTER TABLE "approval_requests"
    ADD CONSTRAINT "approval_requests_exactly_one_target_check"
    CHECK (("inbound_request_id" IS NOT NULL) <> ("goods_receipt_item_id" IS NOT NULL));

ALTER TABLE "inbound_requests"
    ADD CONSTRAINT "inbound_requests_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "inbound_requests_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "inbound_requests_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "WAREHOUSES"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "inbound_requests_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inbound_request_items"
    ADD CONSTRAINT "inbound_request_items_inbound_request_id_fkey" FOREIGN KEY ("inbound_request_id") REFERENCES "inbound_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "inbound_request_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inbound_attachments"
    ADD CONSTRAINT "inbound_attachments_inbound_request_id_fkey" FOREIGN KEY ("inbound_request_id") REFERENCES "inbound_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "inbound_attachments_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inbound_request_history"
    ADD CONSTRAINT "inbound_request_history_inbound_request_id_fkey" FOREIGN KEY ("inbound_request_id") REFERENCES "inbound_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "inbound_request_history_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Goods_Receipts"
    ADD CONSTRAINT "Goods_Receipts_inbound_request_id_fkey" FOREIGN KEY ("inbound_request_id") REFERENCES "inbound_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Goods_Receipt_Items"
    ADD CONSTRAINT "Goods_Receipt_Items_inbound_request_item_id_fkey" FOREIGN KEY ("inbound_request_item_id") REFERENCES "inbound_request_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "approval_requests"
    ADD CONSTRAINT "approval_requests_inbound_request_id_fkey" FOREIGN KEY ("inbound_request_id") REFERENCES "inbound_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "approval_requests_goods_receipt_item_id_fkey" FOREIGN KEY ("goods_receipt_item_id") REFERENCES "Goods_Receipt_Items"("grn_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;
