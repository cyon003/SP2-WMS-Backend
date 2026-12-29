export async function seed(client, feature) {
  await client.query("BEGIN");
  const one = async (sql, args = []) =>
    Object.values((await client.query(sql, args)).rows[0])[0];
  const owner = await one(
    'INSERT INTO "Product_Owners" (owner_name) VALUES ($1) RETURNING owner_id',
    ["Reconciliation fixture"],
  );
  const admin = await one(
    'INSERT INTO "Users" (full_name,email,password_hash) VALUES ($1,$2,$3) RETURNING user_id',
    [
      "Reconciliation administrator",
      "reconcile-admin@example.invalid",
      "unusable-fixture-hash",
    ],
  );
  const staff = await one(
    'INSERT INTO "Users" (full_name,email,password_hash) VALUES ($1,$2,$3) RETURNING user_id',
    [
      "Reconciliation warehouse",
      "reconcile-staff@example.invalid",
      "unusable-fixture-hash",
    ],
  );
  const seller = await one(
    'INSERT INTO "Users" (full_name,email,password_hash) VALUES ($1,$2,$3) RETURNING user_id',
    [
      "Reconciliation seller",
      "reconcile-seller@example.invalid",
      "unusable-fixture-hash",
    ],
  );
  if (feature)
    await client.query('UPDATE "Users" SET owner_id=$1 WHERE user_id=$2', [
      owner,
      seller,
    ]);
  const perm = await one(
    'INSERT INTO "Permissions" (permission_name) VALUES ($1) RETURNING permission_id',
    ["inventory.read"],
  );
  for (const [role, id] of [
    ["ADMIN", admin],
    ["WAREHOUSE_STAFF", staff],
    ["SELLER", seller],
  ]) {
    const rid = await one(
      'INSERT INTO "Roles" (role_name) VALUES ($1) RETURNING role_id',
      [role],
    );
    await client.query('INSERT INTO "User_Roles" VALUES ($1,$2)', [id, rid]);
    await client.query('INSERT INTO "Role_Permissions" VALUES ($1,$2)', [
      rid,
      perm,
    ]);
  }
  const product = await one(
    'INSERT INTO "Products" (owner_id,sku,product_name,unit) VALUES ($1,$2,$3,$4) RETURNING product_id',
    [owner, "RECONCILE-001", "Fixture stock", "unit"],
  );
  const wh = await one(
    'INSERT INTO "WAREHOUSES" (warehouse_name) VALUES ($1) RETURNING warehouse_id',
    ["Fixture warehouse"],
  );
  const zone = await one(
    'INSERT INTO "WAREHOUSE_ZONES" (warehouse_id,zone_name) VALUES ($1,$2) RETURNING zone_id',
    [wh, "A"],
  );
  const loc = await one(
    'INSERT INTO "STORAGE_LOCATIONS" (zone_id,location_code,location_type) VALUES ($1,$2,$3) RETURNING location_id',
    [zone, "A-01", "STORAGE"],
  );
  const lot = await one(
    'INSERT INTO "Inventory_Lots" (product_id,lot_number) VALUES ($1,$2) RETURNING lot_id',
    [product, "LOT-001"],
  );
  const receipt = feature
    ? await one(
        'INSERT INTO "Goods_Receipts" (owner_id,warehouse_id,reference_no,created_by,received_by,status) VALUES ($1,$2,$3,$4,$5,$6) RETURNING grn_id',
        [owner, wh, "RECONCILE-GRN", admin, staff, "COMPLETED"],
      )
    : await one(
        'INSERT INTO "Goods_Receipts" (owner_id,reference_no,received_by,status) VALUES ($1,$2,$3,$4) RETURNING goods_receipt_id',
        [owner, "RECONCILE-GRN", staff, "COMPLETED"],
      );
  const item = feature
    ? await one(
        'INSERT INTO "Goods_Receipt_Items" (grn_id,product_id,lot_id,expected_quantity,received_quantity,accepted_quantity,inspection_complete) VALUES ($1,$2,$3,5,5,5,true) RETURNING grn_item_id',
        [receipt, product, lot],
      )
    : await one(
        'INSERT INTO "Goods_Receipt_Items" (grn_id,product_id,lot_id,received_quantity) VALUES ($1,$2,$3,5) RETURNING grn_item_id',
        [receipt, product, lot],
      );
  const task = await one(
    'INSERT INTO "Putaway_Tasks" (grn_item_id,location_id,assigned_to,quantity,status,completed_at) VALUES ($1,$2,$3,5,$4,NOW()) RETURNING putaway_id',
    [item, loc, staff, "COMPLETED"],
  );
  if (feature)
    await client.query(
      'INSERT INTO "Stock_Movements" (product_id,lot_id,to_location_id,quantity,movement_type,reference_type,reference_id,created_by) VALUES ($1,$2,$3,5,$4,$5,$6,$7)',
      [product, lot, loc, "PUTAWAY", "Putaway_Tasks", task, staff],
    );
  else
    await client.query(
      'INSERT INTO "Stock_Movements" (product_id,to_location_id,quantity,movement_type,reference_type,reference_id,created_by) VALUES ($1,$2,5,$3,$4,$5,$6)',
      [product, loc, "PUTAWAY", "Putaway_Tasks", task, staff],
    );
  const balance = await one(
    'INSERT INTO "Inventory_Balances" (product_id,location_id,lot_id,quantity_on_hand) VALUES ($1,$2,$3,5) RETURNING balance_id',
    [product, loc, lot],
  );
  if (!feature) {
    const batch = await one(
      "INSERT INTO import_batches (file_name,imported_by) VALUES ($1,$2) RETURNING batch_id",
      ["fixture.xlsx", admin],
    );
    const order = await one(
      "INSERT INTO orders (batch_id,owner_id,order_number) VALUES ($1,$2,$3) RETURNING order_id",
      [batch, owner, "RECONCILE-ORDER"],
    );
    const oi = await one(
      "INSERT INTO order_items (order_id,product_id,quantity) VALUES ($1,$2,1) RETURNING order_item_id",
      [order, product],
    );
    await client.query(
      "INSERT INTO stock_allocations (order_item_id,balance_id,allocated_quantity) VALUES ($1,$2,1)",
      [oi, balance],
    );
    const pick = await one(
      "INSERT INTO pick_tasks (order_id,assigned_to) VALUES ($1,$2) RETURNING pick_task_id",
      [order, staff],
    );
    await client.query(
      "INSERT INTO pick_task_items (pick_task_id,order_item_id,location_id,required_quantity) VALUES ($1,$2,$3,1)",
      [pick, oi, loc],
    );
    const packing = await one(
      "INSERT INTO packing_sessions (order_id,packed_by) VALUES ($1,$2) RETURNING packing_id",
      [order, staff],
    );
    await client.query(
      "INSERT INTO packing_items (packing_id,order_item_id) VALUES ($1,$2)",
      [packing, oi],
    );
    const parcel = await one(
      "INSERT INTO parcels (packing_id,tracking_number) VALUES ($1,$2) RETURNING parcel_id",
      [packing, "RECONCILE-TRACKING"],
    );
    const handover = await one(
      "INSERT INTO handover_documents (courier_name,created_by) VALUES ($1,$2) RETURNING handover_id",
      ["Fixture courier", staff],
    );
    await client.query(
      "INSERT INTO handover_parcels (handover_id,parcel_id) VALUES ($1,$2)",
      [handover, parcel],
    );
  }
  await client.query("COMMIT");
}
