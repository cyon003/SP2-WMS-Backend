-- Receiving inspection fields. Defaults preserve compatibility with any existing rows.
ALTER TABLE "Goods_Receipt_Items"
    ADD COLUMN IF NOT EXISTS "expected_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "accepted_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "rejected_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "damaged_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "over_received_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "inspection_complete" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "inspection_notes" TEXT,
    ADD COLUMN IF NOT EXISTS "damage_reason" TEXT,
    ADD COLUMN IF NOT EXISTS "condition" VARCHAR(50),
    ADD COLUMN IF NOT EXISTS "over_received_disposition" VARCHAR(50);

-- Prisma cannot express this composite candidate key/foreign key combination.
CREATE UNIQUE INDEX IF NOT EXISTS "Inventory_Lots_lot_id_product_id_key"
    ON "Inventory_Lots"("lot_id", "product_id");

ALTER TABLE "Goods_Receipt_Items"
    DROP CONSTRAINT IF EXISTS "Goods_Receipt_Items_lot_id_fkey",
    DROP CONSTRAINT IF EXISTS "Goods_Receipt_Items_lot_id_product_id_fkey",
    ADD CONSTRAINT "Goods_Receipt_Items_lot_id_product_id_fkey"
        FOREIGN KEY ("lot_id", "product_id")
        REFERENCES "Inventory_Lots"("lot_id", "product_id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Inventory_Balances"
    DROP CONSTRAINT IF EXISTS "Inventory_Balances_lot_id_fkey",
    DROP CONSTRAINT IF EXISTS "Inventory_Balances_lot_id_product_id_fkey",
    ADD CONSTRAINT "Inventory_Balances_lot_id_product_id_fkey"
        FOREIGN KEY ("lot_id", "product_id")
        REFERENCES "Inventory_Lots"("lot_id", "product_id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Goods_Receipt_Items"
    DROP CONSTRAINT IF EXISTS "Goods_Receipt_Items_quantities_nonnegative_check",
    ADD CONSTRAINT "Goods_Receipt_Items_quantities_nonnegative_check"
        CHECK (
            "expected_quantity" >= 0 AND
            "received_quantity" >= 0 AND
            "accepted_quantity" >= 0 AND
            "rejected_quantity" >= 0 AND
            "damaged_quantity" >= 0 AND
            "over_received_quantity" >= 0
        ),
    DROP CONSTRAINT IF EXISTS "Goods_Receipt_Items_inspection_total_check",
    ADD CONSTRAINT "Goods_Receipt_Items_inspection_total_check"
        CHECK (
            NOT "inspection_complete" OR
            "received_quantity" = "accepted_quantity" + "rejected_quantity" +
                "damaged_quantity" + "over_received_quantity"
        );
