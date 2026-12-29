# Database reconciliation · December 29, 2026

The development database remains at eight migrations. The proposed target is the checked-in Prisma schema plus SQL constraints from 16 migrations. Only isolated databases received migration 16. Do not deploy this branch automatically.

## Lineage and findings

- 1–6 establish the existing application, RBAC, warehouse hierarchy, receiving, balances, allocations, picking, packing and handover. 7 extends authentication and inventory. 8 adds master lifecycle flags. All original SQL remains unchanged.
- 9 adds inspection rules. The earlier receipt check conflicts with unclassified arrivals. Historical quantities and damage reasons must satisfy each intermediate check.
- 10 adds inbound requests and requires exactly one inbound or receipt-item target. Both new columns start null on existing approvals. A populated eight-migration clone failed here with P3018 and SQLSTATE 23514. It contained 175 discrepancy and 31 adjustment records. This is a blocking incompatibility even when the final schema could represent them.
- 11 accepts STORAGE, STAGING and QUARANTINE. The populated fixture has 2,354 BIN locations. An enum cast cannot decide their business meaning.
- 12 introduces notifications and integration records. 13 conditionally creates auth tables and adds owner assignments. Existing camel-case session columns must remain authoritative on the main lineage. 14 conditionally handles the alternative expiry column. 15 has a separate reconciliation path gated by the absence of the receipt item approval column. Never run that path on an unknown lineage without a clone rehearsal.
- 16 replaces the approval check with a positive balance reference for STOCK_ADJUSTMENT and preserves exclusive typed targets for other approvals. A partial unique index prevents simultaneous pending adjustments per balance. The polymorphic reference is still service-validated, not a balance foreign key. The receipt check allows unclassified arrivals and requires final totals including overage to equal receipts. Damage requires a nonblank reason. No generated type changes.

## Deployment decision

Fresh 15 and fresh 16 succeeded. An eight-migration fixture with a user, session and refresh credential reached 16 with identical values. That result does not certify arbitrary warehouse data. Prisma diff reports no modeled drift on the isolated target. Prisma diff alone cannot establish equivalence of SQL-only checks, triggers or partial indexes.

Before upgrading any populated instance, inventory migration checksums and run read-only checks on the eight-migration source.

```sql
SELECT request_type, status, count(*) FROM approval_requests GROUP BY 1,2;
SELECT location_type, count(*) FROM "STORAGE_LOCATIONS" GROUP BY 1;
SELECT reference_id, count(*) FROM approval_requests
 WHERE request_type='STOCK_ADJUSTMENT' AND status='PENDING'
 GROUP BY 1 HAVING count(*) > 1;
SELECT count(*) FROM "Goods_Receipt_Items"
 WHERE expected_quantity <= 0 OR (damaged_quantity > 0 AND nullif(trim(damage_reason),'') IS NULL)
 OR accepted_quantity::bigint + rejected_quantity + damaged_quantity > received_quantity
 OR (inspection_complete AND accepted_quantity::bigint + rejected_quantity + damaged_quantity <> received_quantity);
```

Stop on any existing approval, unsupported location or conflicting receipt. Confirm mappings with warehouse owners. For blocked sites provision an empty side-by-side target through 16, design a reviewed transactional copy preserving IDs, sequences, sessions, owner assignments, approval links and audit rows, then compare projected row fingerprints, FK coverage, allocated totals and movement history before cutover. The existing feature transfer script is for its own legacy lineage only. It refuses unsupported mappings. Do not use it as a general eight-to-sixteen converter. Retain original databases. Do not mark failed migrations applied. Sites already on 15 should verify checksums and constraint names and rehearse 16 separately. No coordinated history edits proposed.

Keep both legacy receipt approval IDs and typed approval targets while consumers use them. Keep explicit seller memberships and legacy owner IDs during transition. Review ambiguous links, multiple pending balances and any alternative snake-case auth lineage before deprecating columns. Physical renaming and index removal need workload evidence and a separate approved deployment.

## Prisma relationship map

Outgoing foreign-key relationships from the schema. Tables retain their mapped SQL names.
- User (`Users`) · owner → ProductOwner
- Role (`Roles`) · No outgoing Prisma foreign key
- Permission (`Permissions`) · No outgoing Prisma foreign key
- UserRole (`User_Roles`) · user → User, role → Role
- RolePermission (`Role_Permissions`) · role → Role, permission → Permission
- AuditLog (`audit_logs`) · user → User
- ApprovalRequest (`approval_requests`) · inboundRequest → InboundRequest, discrepancyItem → GoodsReceiptItem, requestedBy → User, approvedBy → User
- ProductOwner (`Product_Owners`) · No outgoing Prisma foreign key
- OnlineStore (`Online_Stores`) · owner → ProductOwner
- Product (`Products`) · owner → ProductOwner
- ProductBarcode (`Product_Barcodes`) · product → Product
- Warehouse (`WAREHOUSES`) · No outgoing Prisma foreign key
- WarehouseZone (`WAREHOUSE_ZONES`) · warehouse → Warehouse
- StorageLocation (`STORAGE_LOCATIONS`) · zone → WarehouseZone
- GoodsReceipt (`Goods_Receipts`) · owner → ProductOwner, warehouse → Warehouse, createdBy → User, receivedBy → User, inboundRequest → InboundRequest
- GoodsReceiptItem (`Goods_Receipt_Items`) · approval → ApprovalRequest, inboundRequestItem → InboundRequestItem, goodsReceipt → GoodsReceipt, product → Product, lot → InventoryLot
- InventoryLot (`Inventory_Lots`) · product → Product
- InventoryBalance (`Inventory_Balances`) · product → Product, location → StorageLocation, lot → InventoryLot
- StockMovement (`Stock_Movements`) · product → Product, lot → InventoryLot, fromLocation → StorageLocation, toLocation → StorageLocation, createdBy → User
- PutawayTask (`Putaway_Tasks`) · goodsReceiptItem → GoodsReceiptItem, location → StorageLocation, assignedTo → User
- InventoryRequest (`inventory_requests`) · actor → User
- AuthSession (`auth_sessions`) · user → User
- RefreshCredential (`refresh_credentials`) · session → AuthSession
- PasswordReset (`password_resets`) · user → User
- AuthRateLimit (`auth_rate_limits`) · No outgoing Prisma foreign key
- ImportBatch (`import_batches`) · importedBy → User
- Order (`orders`) · batch → ImportBatch, owner → ProductOwner
- OrderItem (`order_items`) · order → Order, product → Product
- StockAllocation (`stock_allocations`) · orderItem → OrderItem, balance → InventoryBalance
- PickTask (`pick_tasks`) · order → Order, assignedTo → User
- PickTaskItem (`pick_task_items`) · pickTask → PickTask, orderItem → OrderItem, location → StorageLocation
- PackingSession (`packing_sessions`) · order → Order, packedBy → User
- PackingItem (`packing_items`) · packingSession → PackingSession, orderItem → OrderItem
- Parcel (`parcels`) · packingSession → PackingSession
- HandoverDocument (`handover_documents`) · createdBy → User
- HandoverParcel (`handover_parcels`) · handoverDocument → HandoverDocument, parcel → Parcel
- InboundRequest (`inbound_requests`) · owner → ProductOwner, submittedBy → User, warehouse → Warehouse, cancelledBy → User
- InboundRequestItem (`inbound_request_items`) · inboundRequest → InboundRequest, product → Product
- InboundAttachment (`inbound_attachments`) · inboundRequest → InboundRequest, uploadedBy → User
- InboundRequestHistory (`inbound_request_history`) · inboundRequest → InboundRequest, changedBy → User
- TaskAssignmentHistory (`task_assignment_history`) · putawayTask → PutawayTask, pickTask → PickTask, goodsReceipt → GoodsReceipt, assignedBy → User, assignedTo → User
- Notification (`notifications`) · inboundRequest → InboundRequest, approvalRequest → ApprovalRequest, goodsReceipt → GoodsReceipt, putawayTask → PutawayTask, pickTask → PickTask
- NotificationRecipient (`notification_recipients`) · notification → Notification, user → User
- Integration (`integrations`) · No outgoing Prisma foreign key
- IntegrationLog (`integration_logs`) · integration → Integration
- ExternalReference (`external_references`) · integration → Integration, goodsReceipt → GoodsReceipt, order → Order, product → Product
- UserProductOwner (`User_Product_Owners`) · user → User, owner → ProductOwner
