-- Receiving inspection fields. Defaults preserve compatibility with any existing rows.
ALTER TABLE "Goods_Receipt_Items"
    ADD COLUMN "expected_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "accepted_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "rejected_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "damaged_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "over_received_quantity" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "inspection_complete" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "inspection_notes" TEXT,
    ADD COLUMN "damage_reason" TEXT,
    ADD COLUMN "condition" VARCHAR(50),
    ADD COLUMN "over_received_disposition" VARCHAR(50);

-- Prisma cannot express this composite candidate key/foreign key combination.
CREATE UNIQUE INDEX "Inventory_Lots_lot_id_product_id_key"
    ON "Inventory_Lots"("lot_id", "product_id");

ALTER TABLE "Goods_Receipt_Items"
    DROP CONSTRAINT "Goods_Receipt_Items_lot_id_fkey",
    ADD CONSTRAINT "Goods_Receipt_Items_lot_id_product_id_fkey"
        FOREIGN KEY ("lot_id", "product_id")
        REFERENCES "Inventory_Lots"("lot_id", "product_id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Inventory_Balances"
    DROP CONSTRAINT "Inventory_Balances_lot_id_fkey",
    ADD CONSTRAINT "Inventory_Balances_lot_id_product_id_fkey"
        FOREIGN KEY ("lot_id", "product_id")
        REFERENCES "Inventory_Lots"("lot_id", "product_id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Goods_Receipt_Items"
    ADD CONSTRAINT "Goods_Receipt_Items_quantities_nonnegative_check"
        CHECK (
            "expected_quantity" >= 0 AND
            "received_quantity" >= 0 AND
            "accepted_quantity" >= 0 AND
            "rejected_quantity" >= 0 AND
            "damaged_quantity" >= 0 AND
            "over_received_quantity" >= 0
        ),
    ADD CONSTRAINT "Goods_Receipt_Items_inspection_total_check"
        CHECK (
            NOT "inspection_complete" OR
            "received_quantity" = "accepted_quantity" + "rejected_quantity" +
                "damaged_quantity" + "over_received_quantity"
        );
