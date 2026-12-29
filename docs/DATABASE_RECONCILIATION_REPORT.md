# Database reconciliation · December 29, 2026

The development database remains at eight migrations. The proposed target is the checked-in Prisma schema plus SQL constraints from 16 migrations. Only isolated databases received migration 16. Do not deploy this branch automatically.

## Populated upgrade decision

The eight-migration warehouse fixture passed a side-by-side rehearsal. Direct in-place deployment remains unsafe. The rehearsal no longer adds BIN to the enum. The checked-in schema, generated client and all 16 SQL files are unchanged by this rehearsal.

### Why migration 10 stops

The inbound migration adds two nullable foreign keys, immediately requires exactly one, and does no backfill. Every legacy row initially has neither. A discrepancy has a receipt item, but an adjustment references a balance, so assigning fake inbound targets would corrupt meaning. Migration 16 is unreachable by a direct upgrade. Migration 11 independently rejects BIN before attempting the cast.

### Tested path

From the backend root, use the existing isolated Stage 3 test environment with STAGE3_DATABASE_URL on loopback port 55438, database siamhub_stage3. Stop other fixture clients first. Run `node scripts/rehearse-populated-upgrade.mjs`. This script requires PostgreSQL database creation privileges and creates a new randomly named database per attempt. No development URL or destination argument is accepted. Keep the clone private because it contains authentication and audit data.

1. Clone the isolated template database. Verify the eight ledger entries and file checksums. Retain the original schema and migration ledger under legacy8 on the clone. Create an empty public schema there. The source itself is unchanged.
2. Apply all 16 migrations in sequence to the empty public schema and verify the full ledger. This avoids evaluating intermediate constraints against incompatible rows. Do not manually mark migrations applied.
3. Check the reviewed fixture signatures and SHA-256 fingerprint of the complete location identity and hierarchy set. Only after both checks succeed, project the legacy BIN type as STORAGE. Existing operational types remain unchanged. Unrecognized shapes report location IDs and abort the copy. Even a matching shape with an altered population blocks the transfer.
4. Check each discrepancy against both the original item approval ID and approval reference. Require an existing balance and no item backlink for adjustments. Abort on unknown types or ambiguous links. Copy rows in foreign-key order in a transaction. Delay the legacy nullable item backlink until the typed approval exists, then restore it. No original row is edited. Preserve adjustment reference IDs, reasons, users, status and audit links.
5. Force deferred balance checks, advance used sequences and compare every original column in both directions using EXCEPT ALL over text projections. Validate typed links and stock bounds before committing. Project only the approved type change for comparison. Compare the public schema directly against the checked-in Prisma schema. Retain failed clones for diagnosis. Never direct applications to a failed clone.

### Authentication and cutover limits

Existing camel-case sessions and refresh credentials copied exactly. The target is built on the main lineage, so the alternate snake-case auth creation path is skipped. No password updates, role grants or session removal. Existing seller links stay intact. No additional owner grants are inferred. Preserving a session does not renew expired credentials.

Team deployment history is unknown. Remote Git contains the merged files, which cannot establish deployment. Before rollout collect each environment's migration names, checksums, finished and rollback timestamps, schema diff and non-sensitive location-type counts. Stop on divergent or partly applied histories. Do not rewrite SQL or reuse a failed namespace.

### Approved location classification

PostgreSQL and Prisma use the existing StorageLocation model with exactly STORAGE, STAGING and QUARANTINE. A physical location code such as BIN-01 is independent of the type. Location IDs, codes, warehouse and zone links, capacity, active flags and all other columns remain unchanged.

The 2,354 records are isolated test fixtures, not a general sample of physical warehouse locations. The original generators at 1a6617d wrote BIN. Their corresponding test definitions now explicitly use STORAGE. Classification was verified by reconstructing those generators' code, capacity, parent and zone patterns. Operational counts below are distinct locations per relationship, not task counts.

| Fixture family | Rows | Balance | Putaway task | Movement | Pick item | Evidence |
|---|---:|---:|---:|---:|---:|---|
| stage3 | 1,170 | 208 | 182 | 208 | 0 | tests/stage3.integration.mjs creates groups of three in zone A with capacities 100, 100 and 2 |
| receiving | 1,120 | 429 | 430 | 429 | 134 | tests/warehouse-fixture.mjs creates pairs with matching warehouse and zone names and capacity 1,000 |
| LOC | 22 | 21 | 0 | 21 | 0 | tests/master-data.integration.mjs creates the standard CRUD storage fixture and updates capacity to 20 |
| UNUSED | 22 | 0 | 0 | 0 | 0 | Same generator explicitly tests storage deactivation and reactivation |
| RACELOC | 20 | 0 | 0 | 0 | 0 | Same generator explicitly tests duplicate creation of storage locations |

All 2,354 matched, including 1,696 without a balance. The unused fixtures are classified by their exact creation contract, never by absence of stock. Zero ambiguous records in this dataset. Never extend this fixture allowlist to an unreviewed warehouse. Obtain a separate approved location inventory there.

The new populated target reconcile_a6bc57ab3be0 has zero modeled drift. The earlier diagnostic databases are retained in isolation. The temporary BIN extension and alternate-schema comparison have been removed from the process. No historical migration was edited.

Normal putaway requires active STORAGE at task creation and completion. Ordinary transfers may move unreserved inventory between active STORAGE and STAGING in one warehouse. QUARANTINE is excluded from ordinary transfers in either direction. Holding areas still count toward physical stock, but are unavailable for allocation, picking and packing. Expiry, allocation and seller rules continue to apply. The web inventory detail displays the original code and type separately.

### Deployment boundary

For production use a separate secured destination with approved access controls, a write freeze, verified snapshot and rollback plan. Do not expose the retained legacy schema to runtime accounts. No cutover authorized.

## Lineage and findings

- 1–6 establish the existing application, RBAC, warehouse hierarchy, receiving, balances, allocations, picking, packing and handover. 7 extends authentication and inventory. 8 adds master lifecycle flags. All original SQL remains unchanged.
- 9 adds inspection rules. The earlier receipt check conflicts with unclassified arrivals. Historical quantities and damage reasons must satisfy each intermediate check.
- 10 adds inbound requests and requires exactly one inbound or receipt-item target. Both new columns start null on existing approvals. A populated eight-migration clone failed here with P3018 and SQLSTATE 23514. It contained 175 discrepancy and 31 adjustment records. This is a blocking incompatibility even when the final schema could represent them.
- 11 accepts STORAGE, STAGING and QUARANTINE. The populated fixture has 2,354 BIN locations. An enum cast cannot decide their business meaning.
- 12 introduces notifications and integration records. 13 conditionally creates auth tables and adds owner assignments. Existing camel-case session columns must remain authoritative on the main lineage. 14 conditionally handles the alternative expiry column. 15 has a separate reconciliation path gated by the absence of the receipt item approval column. Never run that path on an unknown lineage without a clone rehearsal.
- 16 replaces the approval check with a positive balance reference for STOCK_ADJUSTMENT and preserves exclusive typed targets for other approvals. A partial unique index prevents simultaneous pending adjustments per balance. The polymorphic reference is still service-validated, not a balance foreign key. The receipt check allows unclassified arrivals and requires final totals including overage to equal receipts. Damage requires a nonblank reason. No generated type changes.

## Preflight for direct deployment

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
