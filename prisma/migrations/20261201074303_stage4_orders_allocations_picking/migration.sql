-- CreateTable
CREATE TABLE "import_batches" (
    "batch_id" SERIAL NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "imported_by" INTEGER NOT NULL,
    "import_status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("batch_id")
);

-- CreateTable
CREATE TABLE "orders" (
    "order_id" SERIAL NOT NULL,
    "batch_id" INTEGER,
    "owner_id" INTEGER NOT NULL,
    "order_number" VARCHAR(100) NOT NULL,
    "tracking_number" VARCHAR(100),
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("order_id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "order_item_id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("order_item_id")
);

-- CreateTable
CREATE TABLE "stock_allocations" (
    "allocation_id" SERIAL NOT NULL,
    "order_item_id" INTEGER NOT NULL,
    "balance_id" INTEGER NOT NULL,
    "allocated_quantity" INTEGER NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'ALLOCATED',
    "allocated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_allocations_pkey" PRIMARY KEY ("allocation_id")
);

-- CreateTable
CREATE TABLE "pick_tasks" (
    "pick_task_id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "assigned_to" INTEGER,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "pick_tasks_pkey" PRIMARY KEY ("pick_task_id")
);

-- CreateTable
CREATE TABLE "pick_task_items" (
    "pick_item_id" SERIAL NOT NULL,
    "pick_task_id" INTEGER NOT NULL,
    "order_item_id" INTEGER NOT NULL,
    "location_id" INTEGER NOT NULL,
    "required_quantity" INTEGER NOT NULL,
    "picked_quantity" INTEGER NOT NULL DEFAULT 0,
    "location_scan_skipped" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',

    CONSTRAINT "pick_task_items_pkey" PRIMARY KEY ("pick_item_id")
);

-- CreateIndex
CREATE INDEX "import_batches_imported_by_idx" ON "import_batches"("imported_by");

-- CreateIndex
CREATE INDEX "import_batches_import_status_idx" ON "import_batches"("import_status");

-- CreateIndex
CREATE INDEX "import_batches_imported_at_idx" ON "import_batches"("imported_at");

-- CreateIndex
CREATE INDEX "orders_batch_id_idx" ON "orders"("batch_id");

-- CreateIndex
CREATE INDEX "orders_order_number_idx" ON "orders"("order_number");

-- CreateIndex
CREATE INDEX "orders_tracking_number_idx" ON "orders"("tracking_number");

-- CreateIndex
CREATE INDEX "orders_status_idx" ON "orders"("status");

-- CreateIndex
CREATE INDEX "orders_created_at_idx" ON "orders"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "orders_owner_id_order_number_key" ON "orders"("owner_id", "order_number");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_items_product_id_idx" ON "order_items"("product_id");

-- CreateIndex
CREATE INDEX "stock_allocations_order_item_id_idx" ON "stock_allocations"("order_item_id");

-- CreateIndex
CREATE INDEX "stock_allocations_balance_id_idx" ON "stock_allocations"("balance_id");

-- CreateIndex
CREATE INDEX "stock_allocations_status_idx" ON "stock_allocations"("status");

-- CreateIndex
CREATE INDEX "pick_tasks_order_id_idx" ON "pick_tasks"("order_id");

-- CreateIndex
CREATE INDEX "pick_tasks_assigned_to_idx" ON "pick_tasks"("assigned_to");

-- CreateIndex
CREATE INDEX "pick_tasks_status_idx" ON "pick_tasks"("status");

-- CreateIndex
CREATE INDEX "pick_task_items_pick_task_id_idx" ON "pick_task_items"("pick_task_id");

-- CreateIndex
CREATE INDEX "pick_task_items_order_item_id_idx" ON "pick_task_items"("order_item_id");

-- CreateIndex
CREATE INDEX "pick_task_items_location_id_idx" ON "pick_task_items"("location_id");

-- CreateIndex
CREATE INDEX "pick_task_items_status_idx" ON "pick_task_items"("status");

-- AddForeignKey
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_imported_by_fkey" FOREIGN KEY ("imported_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "import_batches"("batch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("order_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_balance_id_fkey" FOREIGN KEY ("balance_id") REFERENCES "Inventory_Balances"("balance_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pick_tasks" ADD CONSTRAINT "pick_tasks_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pick_tasks" ADD CONSTRAINT "pick_tasks_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pick_task_items" ADD CONSTRAINT "pick_task_items_pick_task_id_fkey" FOREIGN KEY ("pick_task_id") REFERENCES "pick_tasks"("pick_task_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pick_task_items" ADD CONSTRAINT "pick_task_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("order_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pick_task_items" ADD CONSTRAINT "pick_task_items_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE;
