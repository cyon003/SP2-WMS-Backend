-- CreateEnum
CREATE TYPE "notification_type" AS ENUM ('APPROVAL_REQUEST', 'APPROVAL_RESULT', 'RECEIVING_UPDATE', 'PUTAWAY_ASSIGNMENT', 'PICKING_ASSIGNMENT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "integration_status" AS ENUM ('ACTIVE', 'INACTIVE', 'ERROR');

-- CreateEnum
CREATE TYPE "integration_operation" AS ENUM ('IMPORT', 'EXPORT', 'SYNC', 'WEBHOOK');

-- CreateEnum
CREATE TYPE "integration_log_status" AS ENUM ('SUCCESS', 'FAILED', 'RETRYING');

-- CreateTable
CREATE TABLE "task_assignment_history" (
    "id" SERIAL NOT NULL,
    "putaway_task_id" INTEGER,
    "pick_task_id" INTEGER,
    "goods_receipt_id" INTEGER,
    "assigned_by_id" INTEGER NOT NULL,
    "assigned_to_id" INTEGER NOT NULL,
    "note" TEXT,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_assignment_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "notification_type" "notification_type" NOT NULL,
    "inbound_request_id" INTEGER,
    "approval_request_id" INTEGER,
    "goods_receipt_id" INTEGER,
    "putaway_task_id" INTEGER,
    "pick_task_id" INTEGER,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_recipients" (
    "id" SERIAL NOT NULL,
    "notification_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "is_read" BOOLEAN NOT NULL,
    "read_at" TIMESTAMP(3),

    CONSTRAINT "notification_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integrations" (
    "id" SERIAL NOT NULL,
    "integration_name" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "integration_status" NOT NULL,
    "configuration" JSON NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_logs" (
    "id" SERIAL NOT NULL,
    "integration_id" INTEGER NOT NULL,
    "operation" "integration_operation" NOT NULL,
    "status" "integration_log_status" NOT NULL,
    "request_payload" JSON,
    "response_payload" JSON,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_references" (
    "id" SERIAL NOT NULL,
    "integration_id" INTEGER NOT NULL,
    "goods_receipt_id" INTEGER,
    "order_id" INTEGER,
    "product_id" INTEGER,
    "external_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_assignment_history_putaway_task_id_idx" ON "task_assignment_history"("putaway_task_id");

-- CreateIndex
CREATE INDEX "task_assignment_history_pick_task_id_idx" ON "task_assignment_history"("pick_task_id");

-- CreateIndex
CREATE INDEX "task_assignment_history_goods_receipt_id_idx" ON "task_assignment_history"("goods_receipt_id");

-- CreateIndex
CREATE INDEX "task_assignment_history_assigned_by_id_idx" ON "task_assignment_history"("assigned_by_id");

-- CreateIndex
CREATE INDEX "task_assignment_history_assigned_to_id_idx" ON "task_assignment_history"("assigned_to_id");

-- CreateIndex
CREATE INDEX "notifications_inbound_request_id_idx" ON "notifications"("inbound_request_id");

-- CreateIndex
CREATE INDEX "notifications_approval_request_id_idx" ON "notifications"("approval_request_id");

-- CreateIndex
CREATE INDEX "notifications_goods_receipt_id_idx" ON "notifications"("goods_receipt_id");

-- CreateIndex
CREATE INDEX "notifications_putaway_task_id_idx" ON "notifications"("putaway_task_id");

-- CreateIndex
CREATE INDEX "notifications_pick_task_id_idx" ON "notifications"("pick_task_id");

-- CreateIndex
CREATE INDEX "notifications_notification_type_idx" ON "notifications"("notification_type");

-- CreateIndex
CREATE INDEX "notification_recipients_user_id_idx" ON "notification_recipients"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_recipients_notification_id_user_id_key" ON "notification_recipients"("notification_id", "user_id");

-- CreateIndex
CREATE INDEX "integrations_status_idx" ON "integrations"("status");

-- CreateIndex
CREATE INDEX "integration_logs_integration_id_idx" ON "integration_logs"("integration_id");

-- CreateIndex
CREATE INDEX "integration_logs_operation_idx" ON "integration_logs"("operation");

-- CreateIndex
CREATE INDEX "integration_logs_status_idx" ON "integration_logs"("status");

-- CreateIndex
CREATE INDEX "integration_logs_created_at_idx" ON "integration_logs"("created_at");

-- CreateIndex
CREATE INDEX "external_references_goods_receipt_id_idx" ON "external_references"("goods_receipt_id");

-- CreateIndex
CREATE INDEX "external_references_order_id_idx" ON "external_references"("order_id");

-- CreateIndex
CREATE INDEX "external_references_product_id_idx" ON "external_references"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "external_references_integration_id_external_id_key" ON "external_references"("integration_id", "external_id");

-- AddForeignKey
ALTER TABLE "task_assignment_history" ADD CONSTRAINT "task_assignment_history_putaway_task_id_fkey" FOREIGN KEY ("putaway_task_id") REFERENCES "Putaway_Tasks"("putaway_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_assignment_history" ADD CONSTRAINT "task_assignment_history_pick_task_id_fkey" FOREIGN KEY ("pick_task_id") REFERENCES "pick_tasks"("pick_task_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_assignment_history" ADD CONSTRAINT "task_assignment_history_goods_receipt_id_fkey" FOREIGN KEY ("goods_receipt_id") REFERENCES "Goods_Receipts"("goods_receipt_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_assignment_history" ADD CONSTRAINT "task_assignment_history_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_assignment_history" ADD CONSTRAINT "task_assignment_history_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_inbound_request_id_fkey" FOREIGN KEY ("inbound_request_id") REFERENCES "inbound_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_approval_request_id_fkey" FOREIGN KEY ("approval_request_id") REFERENCES "approval_requests"("approval_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_goods_receipt_id_fkey" FOREIGN KEY ("goods_receipt_id") REFERENCES "Goods_Receipts"("goods_receipt_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_putaway_task_id_fkey" FOREIGN KEY ("putaway_task_id") REFERENCES "Putaway_Tasks"("putaway_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_pick_task_id_fkey" FOREIGN KEY ("pick_task_id") REFERENCES "pick_tasks"("pick_task_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_logs" ADD CONSTRAINT "integration_logs_integration_id_fkey" FOREIGN KEY ("integration_id") REFERENCES "integrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_references" ADD CONSTRAINT "external_references_integration_id_fkey" FOREIGN KEY ("integration_id") REFERENCES "integrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_references" ADD CONSTRAINT "external_references_goods_receipt_id_fkey" FOREIGN KEY ("goods_receipt_id") REFERENCES "Goods_Receipts"("goods_receipt_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_references" ADD CONSTRAINT "external_references_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_references" ADD CONSTRAINT "external_references_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "task_assignment_history"
    ADD CONSTRAINT "task_assignment_history_exactly_one_task_check"
    CHECK (
        (CASE WHEN "putaway_task_id" IS NULL THEN 0 ELSE 1 END) +
        (CASE WHEN "pick_task_id" IS NULL THEN 0 ELSE 1 END) +
        (CASE WHEN "goods_receipt_id" IS NULL THEN 0 ELSE 1 END) = 1
    );

ALTER TABLE "notifications"
    ADD CONSTRAINT "notifications_exactly_one_source_check"
    CHECK (
        (CASE WHEN "inbound_request_id" IS NULL THEN 0 ELSE 1 END) +
        (CASE WHEN "approval_request_id" IS NULL THEN 0 ELSE 1 END) +
        (CASE WHEN "goods_receipt_id" IS NULL THEN 0 ELSE 1 END) +
        (CASE WHEN "putaway_task_id" IS NULL THEN 0 ELSE 1 END) +
        (CASE WHEN "pick_task_id" IS NULL THEN 0 ELSE 1 END) = 1
    );

ALTER TABLE "external_references"
    ADD CONSTRAINT "external_references_exactly_one_source_check"
    CHECK (
        (CASE WHEN "goods_receipt_id" IS NULL THEN 0 ELSE 1 END) +
        (CASE WHEN "order_id" IS NULL THEN 0 ELSE 1 END) +
        (CASE WHEN "product_id" IS NULL THEN 0 ELSE 1 END) = 1
    );
