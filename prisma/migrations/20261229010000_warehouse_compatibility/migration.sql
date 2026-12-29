-- Applies after the merged 15-migration lineage. Earlier populated installations
-- must pass the inbound-target and location checks before deploying this file.
BEGIN;
ALTER TABLE approval_requests
  DROP CONSTRAINT approval_requests_exactly_one_target_check,
  ADD CONSTRAINT approval_requests_exactly_one_target_check CHECK (
    CASE WHEN request_type = 'STOCK_ADJUSTMENT'
      THEN inbound_request_id IS NULL AND goods_receipt_item_id IS NULL AND reference_id > 0
      ELSE (inbound_request_id IS NOT NULL) <> (goods_receipt_item_id IS NOT NULL)
    END
  );
CREATE UNIQUE INDEX approval_requests_one_pending_balance
  ON approval_requests(reference_id)
  WHERE request_type = 'STOCK_ADJUSTMENT' AND status = 'PENDING';

-- Physical arrivals can be recorded before inspection. Only classified units
-- count towards the total. Completed inspections must still balance exactly.
ALTER TABLE "Goods_Receipt_Items"
  DROP CONSTRAINT receipt_item_quantities,
  DROP CONSTRAINT "Goods_Receipt_Items_quantities_nonnegative_check",
  DROP CONSTRAINT "Goods_Receipt_Items_inspection_total_check",
  ADD CONSTRAINT receipt_item_quantities CHECK (
    expected_quantity > 0 AND received_quantity >= 0 AND accepted_quantity >= 0
    AND rejected_quantity >= 0 AND damaged_quantity >= 0 AND over_received_quantity >= 0
    AND (damaged_quantity = 0 OR COALESCE(length(trim(damage_reason)),0) > 0)
    AND accepted_quantity::bigint + rejected_quantity + damaged_quantity + over_received_quantity <= received_quantity
    AND (NOT inspection_complete OR
      accepted_quantity::bigint + rejected_quantity + damaged_quantity + over_received_quantity = received_quantity)
  );
COMMIT;
