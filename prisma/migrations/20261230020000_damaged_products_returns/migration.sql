CREATE TYPE "damage_report_status" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED');
CREATE TYPE "damage_source" AS ENUM ('AVAILABLE', 'RESERVED');
CREATE TYPE "stock_return_status" AS ENUM ('PENDING', 'APPROVED', 'RECEIVED', 'REJECTED', 'CANCELLED');

CREATE TABLE "damage_reports" (
  "damage_report_id" SERIAL PRIMARY KEY,
  "owner_id" INTEGER NOT NULL,
  "balance_id" INTEGER NOT NULL,
  "source" "damage_source" NOT NULL,
  "quantity" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "damage_report_status" NOT NULL DEFAULT 'PENDING',
  "reported_by" INTEGER NOT NULL,
  "reviewed_by" INTEGER,
  "reported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewed_at" TIMESTAMP(3),
  "remarks" TEXT,
  CONSTRAINT "damage_reports_owner_id_fkey"
    FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "damage_reports_balance_id_fkey"
    FOREIGN KEY ("balance_id") REFERENCES "Inventory_Balances"("balance_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "damage_reports_reported_by_fkey"
    FOREIGN KEY ("reported_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "damage_reports_reviewed_by_fkey"
    FOREIGN KEY ("reviewed_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "damage_reports_quantity_check" CHECK ("quantity" > 0)
);

CREATE INDEX "damage_reports_owner_id_status_idx" ON "damage_reports"("owner_id", "status");
CREATE INDEX "damage_reports_balance_id_status_idx" ON "damage_reports"("balance_id", "status");
CREATE INDEX "damage_reports_reported_by_idx" ON "damage_reports"("reported_by");

CREATE TABLE "stock_returns" (
  "return_id" SERIAL PRIMARY KEY,
  "owner_id" INTEGER NOT NULL,
  "warehouse_id" INTEGER NOT NULL,
  "location_id" INTEGER,
  "order_id" INTEGER,
  "product_id" INTEGER NOT NULL,
  "lot_id" INTEGER,
  "quantity" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "stock_return_status" NOT NULL DEFAULT 'PENDING',
  "requested_by" INTEGER NOT NULL,
  "reviewed_by" INTEGER,
  "received_by" INTEGER,
  "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewed_at" TIMESTAMP(3),
  "received_at" TIMESTAMP(3),
  "remarks" TEXT,
  CONSTRAINT "stock_returns_owner_id_fkey"
    FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_returns_warehouse_id_fkey"
    FOREIGN KEY ("warehouse_id") REFERENCES "WAREHOUSES"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_returns_location_id_fkey"
    FOREIGN KEY ("location_id") REFERENCES "STORAGE_LOCATIONS"("location_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_returns_order_id_fkey"
    FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_returns_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_returns_lot_id_product_id_fkey"
    FOREIGN KEY ("lot_id", "product_id") REFERENCES "Inventory_Lots"("lot_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_returns_requested_by_fkey"
    FOREIGN KEY ("requested_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_returns_reviewed_by_fkey"
    FOREIGN KEY ("reviewed_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_returns_received_by_fkey"
    FOREIGN KEY ("received_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_returns_quantity_check" CHECK ("quantity" > 0)
);

CREATE INDEX "stock_returns_owner_id_status_idx" ON "stock_returns"("owner_id", "status");
CREATE INDEX "stock_returns_warehouse_id_status_idx" ON "stock_returns"("warehouse_id", "status");
CREATE INDEX "stock_returns_order_id_idx" ON "stock_returns"("order_id");
CREATE INDEX "stock_returns_product_id_idx" ON "stock_returns"("product_id");
CREATE INDEX "stock_returns_lot_id_idx" ON "stock_returns"("lot_id");
