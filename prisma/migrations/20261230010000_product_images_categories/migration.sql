-- Add classification without rewriting existing products or warehouse history.
BEGIN;
CREATE TABLE "product_categories" (
    "category_id" SERIAL NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "category_name" VARCHAR(150) NOT NULL,
    "description" TEXT,
    "parent_id" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "product_categories_pkey" PRIMARY KEY ("category_id"),
    CONSTRAINT "product_categories_name_check" CHECK (length(btrim("category_name")) > 0),
    CONSTRAINT "product_categories_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "category_id")
);
-- This key lets foreign keys require both the category ID and its owner to match.
CREATE UNIQUE INDEX "product_categories_owner_id_category_id_key" ON "product_categories"("owner_id", "category_id");
CREATE INDEX "product_categories_owner_id_parent_id_idx" ON "product_categories"("owner_id", "parent_id");
-- NULL parent IDs represent roots, so they need a separate uniqueness rule.
CREATE UNIQUE INDEX "product_categories_root_name_key" ON "product_categories"("owner_id", lower("category_name")) WHERE "parent_id" IS NULL;
CREATE UNIQUE INDEX "product_categories_sibling_name_key" ON "product_categories"("owner_id", "parent_id", lower("category_name")) WHERE "parent_id" IS NOT NULL;
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_owner_id_parent_id_fkey" FOREIGN KEY ("owner_id", "parent_id") REFERENCES "product_categories"("owner_id", "category_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing rows receive NULL; classification does not alter SKU, stock, or allocations.
ALTER TABLE "Products" ADD COLUMN "category_id" INTEGER;
CREATE INDEX "Products_owner_id_category_id_idx" ON "Products"("owner_id", "category_id");
ALTER TABLE "Products" ADD CONSTRAINT "Products_owner_id_category_id_fkey" FOREIGN KEY ("owner_id", "category_id") REFERENCES "product_categories"("owner_id", "category_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Store ordered image links and leave the actual files at the client/CDN URL.
CREATE TABLE "product_images" (
    "image_id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "image_url" VARCHAR(2048) NOT NULL,
    "alt_text" VARCHAR(255),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "product_images_pkey" PRIMARY KEY ("image_id"),
    CONSTRAINT "product_images_sort_order_check" CHECK ("sort_order" >= 0)
);
CREATE UNIQUE INDEX "product_images_product_id_image_url_key" ON "product_images"("product_id", "image_url");
CREATE INDEX "product_images_product_id_sort_order_idx" ON "product_images"("product_id", "sort_order");
-- Transactions select a replacement before completing deletion/demotion of a primary image.
CREATE UNIQUE INDEX "product_images_one_primary_key" ON "product_images"("product_id") WHERE "is_primary";
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Products"("product_id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;
