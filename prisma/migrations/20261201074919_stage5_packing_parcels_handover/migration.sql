-- CreateTable
CREATE TABLE "packing_sessions" (
    "packing_id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "packed_by" INTEGER NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'IN_PROGRESS',
    "actual_weight" DECIMAL(10,2),
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "packing_sessions_pkey" PRIMARY KEY ("packing_id")
);

-- CreateTable
CREATE TABLE "packing_items" (
    "packing_item_id" SERIAL NOT NULL,
    "packing_id" INTEGER NOT NULL,
    "order_item_id" INTEGER NOT NULL,
    "checked_quantity" INTEGER NOT NULL DEFAULT 0,
    "verification_status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',

    CONSTRAINT "packing_items_pkey" PRIMARY KEY ("packing_item_id")
);

-- CreateTable
CREATE TABLE "parcels" (
    "parcel_id" SERIAL NOT NULL,
    "packing_id" INTEGER NOT NULL,
    "tracking_number" VARCHAR(100),
    "expected_weight" DECIMAL(10,2),
    "actual_weight" DECIMAL(10,2),
    "status" VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "parcels_pkey" PRIMARY KEY ("parcel_id")
);

-- CreateTable
CREATE TABLE "handover_documents" (
    "handover_id" SERIAL NOT NULL,
    "courier_name" VARCHAR(100) NOT NULL,
    "vehicle_number" VARCHAR(50),
    "created_by" INTEGER NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    "handed_over_at" TIMESTAMP(3),

    CONSTRAINT "handover_documents_pkey" PRIMARY KEY ("handover_id")
);

-- CreateTable
CREATE TABLE "handover_parcels" (
    "handover_parcel_id" SERIAL NOT NULL,
    "handover_id" INTEGER NOT NULL,
    "parcel_id" INTEGER NOT NULL,
    "scanned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "handover_parcels_pkey" PRIMARY KEY ("handover_parcel_id")
);

-- CreateIndex
CREATE INDEX "packing_sessions_order_id_idx" ON "packing_sessions"("order_id");

-- CreateIndex
CREATE INDEX "packing_sessions_packed_by_idx" ON "packing_sessions"("packed_by");

-- CreateIndex
CREATE INDEX "packing_sessions_status_idx" ON "packing_sessions"("status");

-- CreateIndex
CREATE INDEX "packing_items_order_item_id_idx" ON "packing_items"("order_item_id");

-- CreateIndex
CREATE INDEX "packing_items_verification_status_idx" ON "packing_items"("verification_status");

-- CreateIndex
CREATE UNIQUE INDEX "packing_items_packing_id_order_item_id_key" ON "packing_items"("packing_id", "order_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "parcels_tracking_number_key" ON "parcels"("tracking_number");

-- CreateIndex
CREATE INDEX "parcels_packing_id_idx" ON "parcels"("packing_id");

-- CreateIndex
CREATE INDEX "parcels_status_idx" ON "parcels"("status");

-- CreateIndex
CREATE INDEX "handover_documents_created_by_idx" ON "handover_documents"("created_by");

-- CreateIndex
CREATE INDEX "handover_documents_courier_name_idx" ON "handover_documents"("courier_name");

-- CreateIndex
CREATE INDEX "handover_documents_status_idx" ON "handover_documents"("status");

-- CreateIndex
CREATE INDEX "handover_documents_handed_over_at_idx" ON "handover_documents"("handed_over_at");

-- CreateIndex
CREATE INDEX "handover_parcels_parcel_id_idx" ON "handover_parcels"("parcel_id");

-- CreateIndex
CREATE UNIQUE INDEX "handover_parcels_handover_id_parcel_id_key" ON "handover_parcels"("handover_id", "parcel_id");

-- AddForeignKey
ALTER TABLE "packing_sessions" ADD CONSTRAINT "packing_sessions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_sessions" ADD CONSTRAINT "packing_sessions_packed_by_fkey" FOREIGN KEY ("packed_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_items" ADD CONSTRAINT "packing_items_packing_id_fkey" FOREIGN KEY ("packing_id") REFERENCES "packing_sessions"("packing_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_items" ADD CONSTRAINT "packing_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("order_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcels" ADD CONSTRAINT "parcels_packing_id_fkey" FOREIGN KEY ("packing_id") REFERENCES "packing_sessions"("packing_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover_documents" ADD CONSTRAINT "handover_documents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover_parcels" ADD CONSTRAINT "handover_parcels_handover_id_fkey" FOREIGN KEY ("handover_id") REFERENCES "handover_documents"("handover_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover_parcels" ADD CONSTRAINT "handover_parcels_parcel_id_fkey" FOREIGN KEY ("parcel_id") REFERENCES "parcels"("parcel_id") ON DELETE RESTRICT ON UPDATE CASCADE;
