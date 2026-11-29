-- CreateTable
CREATE TABLE "Product_Owners" (
    "owner_id" SERIAL NOT NULL,
    "owner_name" VARCHAR(150) NOT NULL,
    "address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Product_Owners_pkey" PRIMARY KEY ("owner_id")
);

-- CreateTable
CREATE TABLE "Online_Stores" (
    "store_id" SERIAL NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "store_name" VARCHAR(150) NOT NULL,
    "platform" VARCHAR(100) NOT NULL,

    CONSTRAINT "Online_Stores_pkey" PRIMARY KEY ("store_id")
);

-- CreateTable
CREATE TABLE "Products" (
    "product_id" SERIAL NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "sku" VARCHAR(100) NOT NULL,
    "product_name" VARCHAR(255) NOT NULL,
    "unit" VARCHAR(50) NOT NULL,
    "weight" DECIMAL(10,2),
    "tracks_lot" BOOLEAN NOT NULL DEFAULT false,
    "tracks_expiry" BOOLEAN NOT NULL DEFAULT false,
    "min_stock_level" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Products_pkey" PRIMARY KEY ("product_id")
);

-- CreateTable
CREATE TABLE "Product_Barcodes" (
    "barcode_id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "barcode_value" VARCHAR(150) NOT NULL,

    CONSTRAINT "Product_Barcodes_pkey" PRIMARY KEY ("barcode_id")
);

-- CreateTable
CREATE TABLE "WAREHOUSES" (
    "warehouse_id" SERIAL NOT NULL,
    "warehouse_name" VARCHAR NOT NULL,
    "address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WAREHOUSES_pkey" PRIMARY KEY ("warehouse_id")
);

-- CreateTable
CREATE TABLE "WAREHOUSE_ZONES" (
    "zone_id" SERIAL NOT NULL,
    "warehouse_id" INTEGER NOT NULL,
    "zone_name" VARCHAR NOT NULL,
    "description" TEXT,

    CONSTRAINT "WAREHOUSE_ZONES_pkey" PRIMARY KEY ("zone_id")
);

-- CreateTable
CREATE TABLE "STORAGE_LOCATIONS" (
    "location_id" SERIAL NOT NULL,
    "zone_id" INTEGER NOT NULL,
    "location_code" VARCHAR NOT NULL,
    "row_no" VARCHAR,
    "level_no" VARCHAR,
    "bay_no" VARCHAR,
    "capacity" INTEGER,
    "location_type" VARCHAR NOT NULL,

    CONSTRAINT "STORAGE_LOCATIONS_pkey" PRIMARY KEY ("location_id")
);

-- CreateIndex
CREATE INDEX "Online_Stores_owner_id_idx" ON "Online_Stores"("owner_id");

-- CreateIndex
CREATE INDEX "Products_sku_idx" ON "Products"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "Products_owner_id_sku_key" ON "Products"("owner_id", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "Product_Barcodes_barcode_value_key" ON "Product_Barcodes"("barcode_value");

-- CreateIndex
CREATE INDEX "Product_Barcodes_product_id_idx" ON "Product_Barcodes"("product_id");

-- CreateIndex
CREATE INDEX "WAREHOUSE_ZONES_warehouse_id_idx" ON "WAREHOUSE_ZONES"("warehouse_id");

-- CreateIndex
CREATE UNIQUE INDEX "WAREHOUSE_ZONES_warehouse_id_zone_name_key" ON "WAREHOUSE_ZONES"("warehouse_id", "zone_name");

-- CreateIndex
CREATE UNIQUE INDEX "STORAGE_LOCATIONS_location_code_key" ON "STORAGE_LOCATIONS"("location_code");

-- CreateIndex
CREATE INDEX "STORAGE_LOCATIONS_zone_id_idx" ON "STORAGE_LOCATIONS"("zone_id");

-- CreateIndex
CREATE INDEX "STORAGE_LOCATIONS_location_type_idx" ON "STORAGE_LOCATIONS"("location_type");

-- AddForeignKey
ALTER TABLE "Online_Stores" ADD CONSTRAINT "Online_Stores_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Products" ADD CONSTRAINT "Products_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product_Barcodes" ADD CONSTRAINT "Product_Barcodes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WAREHOUSE_ZONES" ADD CONSTRAINT "WAREHOUSE_ZONES_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "WAREHOUSES"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "STORAGE_LOCATIONS" ADD CONSTRAINT "STORAGE_LOCATIONS_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "WAREHOUSE_ZONES"("zone_id") ON DELETE RESTRICT ON UPDATE CASCADE;
