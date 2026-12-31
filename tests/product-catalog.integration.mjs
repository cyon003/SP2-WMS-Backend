import assert from "node:assert/strict";
import { test } from "node:test";
import {
  db,
  call,
  ownerA,
  ownerB,
  key,
  fixture,
  ready,
  task,
  completion,
  ok,
  stock,
} from "./warehouse-fixture.mjs";

// Every assertion goes through the mounted Express routes, backed by isolated PostgreSQL.
async function request(
  path,
  method = "GET",
  body,
  role = "OFFICE_STAFF",
  expected = 200,
) {
  const result = await call(path, { method, body, role });
  assert.equal(result.status, expected, JSON.stringify(result.body));
  return result.body;
}
const category = (extra = {}) =>
  request(
    "/product-categories",
    "POST",
    { ownerId: ownerA.id, categoryName: key(), ...extra },
    "OFFICE_STAFF",
    201,
  );
const product = (extra = {}) =>
  request(
    "/products",
    "POST",
    {
      ownerId: ownerA.id,
      sku: key(),
      productName: "Catalog product",
      unit: "piece",
      ...extra,
    },
    "OFFICE_STAFF",
    201,
  );
const image = (p, extra = {}) =>
  request(
    `/products/${p.id}/images`,
    "POST",
    { imageUrl: `https://images.example.invalid/${key()}.png`, ...extra },
    "OFFICE_STAFF",
    201,
  );

test("new routes reject anonymous requests, unknown fields and invalid query input", async () => {
  // Check the mounted routes so malformed input cannot bypass authentication or strict schemas.
  const p = await product();
  for (const path of [
    "/product-categories",
    "/product-categories/1",
    `/products/${p.id}/images`,
    `/products/${p.id}/images/1`,
  ])
    await request(path, "GET", undefined, null, 401);
  for (const query of [
    "page=0",
    "pageSize=101",
    "unknown=1",
    "sortBy=passwordHash",
  ])
    await request(
      "/product-categories?" + query,
      "GET",
      undefined,
      "ADMIN",
      422,
    );
  await request(
    `/products/${p.id}/images?ownerId=${ownerA.id}`,
    "GET",
    undefined,
    "ADMIN",
    422,
  );
  await request(
    `/products/${p.id}/images`,
    "POST",
    { imageUrl: "javascript:alert(1)" },
    "ADMIN",
    422,
  );
  await request(
    `/products/${p.id}/images/1?page=1`,
    "GET",
    undefined,
    "ADMIN",
    422,
  );
  await request(
    `/products/${p.id}/images/1`,
    "DELETE",
    { force: true },
    "ADMIN",
    422,
  );
});

test("category sibling names are case-insensitive and can repeat under another parent or owner", async () => {
  // Different owners and branches can reuse labels; duplicate siblings would make client-data mapping ambiguous.
  const label = "Catalog-" + key();
  const a = await category({ categoryName: "  " + label + "  " });
  assert.equal(a.categoryName, label);
  await request(
    "/product-categories",
    "POST",
    { ownerId: ownerA.id, categoryName: label.toUpperCase() },
    "ADMIN",
    409,
  );
  const b = await category();
  await category({ categoryName: label, parentId: b.id });
  await request(
    "/product-categories",
    "POST",
    { ownerId: ownerA.id, categoryName: label.toLowerCase(), parentId: b.id },
    "ADMIN",
    409,
  );
  await category({ ownerId: ownerB.id, categoryName: label });
  assert.equal(
    (await db.productCategory.findUnique({ where: { id: a.id } })).categoryName,
    label,
  );
});

test("hierarchy edits reject cycles, foreign parents, inactive parents and ownership changes", async () => {
  // Exercise invalid tree moves and a valid root move while preserving category identity.
  const a = await category(),
    b = await category({ parentId: a.id }),
    c = await category({ parentId: b.id });
  const foreign = await category({ ownerId: ownerB.id });
  for (const patch of [
    { parentId: a.id },
    { parentId: c.id },
    { ownerId: ownerB.id },
  ])
    await request(`/product-categories/${a.id}`, "PATCH", patch, "ADMIN", 409);
  await request(
    `/product-categories/${a.id}`,
    "PATCH",
    { parentId: foreign.id },
    "ADMIN",
    422,
  );
  const archived = await category({ active: false });
  await request(
    `/product-categories/${a.id}`,
    "PATCH",
    { parentId: archived.id },
    "ADMIN",
    422,
  );
  // A valid reparent preserves the node ID and can move a child back to the root level.
  const moved = await request(`/product-categories/${c.id}`, "PATCH", {
    parentId: null,
    description: "Root now",
  });
  assert.equal(moved.parentId, null);
  assert.equal(moved.id, c.id);
});

test("category reads, root filters, search and totals remain seller-scoped", async () => {
  // Pagination totals must not reveal another seller's categories.
  const root = await category(),
    child = await category({ parentId: root.id });
  const roots = await request(
    `/product-categories?ownerId=${ownerA.id}&parentId=null&search=${root.categoryName}`,
    "GET",
    undefined,
    "SELLER_A",
  );
  assert.equal(roots.total, 1);
  const children = await request(
    `/product-categories?parentId=${root.id}&pageSize=1&sortBy=categoryName`,
    "GET",
    undefined,
    "SELLER_A",
  );
  assert.equal(children.rows[0].id, child.id);
  assert.equal(children.total, 1);
  await request(
    `/product-categories/${root.id}`,
    "GET",
    undefined,
    "SELLER_B",
    404,
  );
  assert.equal(
    (
      await request(
        `/product-categories?ownerId=${ownerA.id}`,
        "GET",
        undefined,
        "SELLER_B",
      )
    ).total,
    0,
  );
  await request(
    "/product-categories",
    "GET",
    undefined,
    "WAREHOUSE_STAFF",
    403,
  );
});

test("product classification persists, filters correctly and rejects foreign or inactive categories", async () => {
  // Classification is optional metadata, but a new assignment must be active and owned by the product seller.
  const c = await category(),
    other = await category({ ownerId: ownerB.id }),
    inactive = await category({ active: false });
  const p = await product({ categoryId: c.id });
  assert.equal(p.category.id, c.id);
  assert.deepEqual(p.images, []);
  assert.equal(
    (await request(`/products?categoryId=${c.id}`)).rows[0].id,
    p.id,
  );
  for (const id of [other.id, inactive.id])
    await request(
      `/products/${p.id}`,
      "PATCH",
      { categoryId: id },
      "ADMIN",
      422,
    );
  assert.equal((await request(`/products/${p.id}`)).categoryId, c.id);
  await request(`/products/${p.id}`, "PATCH", { categoryId: null });
  const empty = await request(`/products?categoryId=null&search=${p.sku}`);
  assert.equal(empty.total, 1);
  assert.equal(empty.rows[0].category, null);
  await request("/warehouses?categoryId=1", "GET", undefined, "ADMIN", 422);
});

test("category archival preserves references and blocks live products and children", async () => {
  // Keep historical classification while preventing active products from silently losing a usable category.
  const c = await category(),
    child = await category({ parentId: c.id });
  await request(
    `/product-categories/${c.id}`,
    "PATCH",
    { active: false },
    "ADMIN",
    409,
  );
  await request(`/product-categories/${child.id}`, "PATCH", { active: false });
  const p = await product({ categoryId: c.id });
  await request(
    `/product-categories/${c.id}`,
    "PATCH",
    { active: false },
    "ADMIN",
    409,
  );
  await request(`/products/${p.id}`, "PATCH", { active: false });
  await request(`/product-categories/${c.id}`, "PATCH", { active: false });
  assert.equal((await request(`/products/${p.id}`)).categoryId, c.id);
  await request(`/products/${p.id}`, "PATCH", {
    productName: "Archived metadata",
  });
  await request(`/products/${p.id}`, "PATCH", { active: true }, "ADMIN", 422);
  await request(`/product-categories/${c.id}`, "PATCH", { active: true });
  await request(`/products/${p.id}`, "PATCH", { active: true });
});

test("image URL CRUD, ordered pagination and embedded product reads persist", async () => {
  // Read back both nested and product-level responses to verify persisted, cover-first gallery metadata.
  const p = await product();
  const first = await image(p, {
    isPrimary: false,
    altText: "Cover",
    sortOrder: 10,
  });
  assert.equal(first.isPrimary, true);
  const second = await image(p, { isPrimary: true, sortOrder: 2 });
  const third = await image(p, { sortOrder: 1 });
  const gallery = await request(`/products/${p.id}/images?pageSize=2`);
  assert.equal(gallery.total, 3);
  assert.deepEqual(
    gallery.rows.map((i) => i.id),
    [second.id, third.id],
  );
  const changed = await request(
    `/products/${p.id}/images/${third.id}`,
    "PATCH",
    {
      altText: null,
      imageUrl:
        "https://Images.Example.invalid:443/replacement-" + p.id + ".png",
    },
  );
  assert.equal(changed.altText, null);
  assert.ok(changed.imageUrl.startsWith("https://images.example.invalid/"));
  assert.equal((await request(`/products/${p.id}`)).images[0].id, second.id);
  assert.equal(
    (await db.productImage.findUnique({ where: { id: third.id } })).imageUrl,
    changed.imageUrl,
  );
  await request(
    `/products/${p.id}/images/${first.id}`,
    "GET",
    undefined,
    "SELLER_A",
  );
  await request(
    `/products/${p.id}/images/${third.id}`,
    "PATCH",
    {},
    "ADMIN",
    422,
  );
});

test("gallery nesting and mutations enforce owner, role and active-product rules", async () => {
  // An image ID alone must not bypass the product in its URL or the seller and lifecycle checks.
  const p = await product(),
    q = await product(),
    i = await image(p);
  for (const method of ["GET", "PATCH", "DELETE"])
    await request(
      `/products/${q.id}/images/${i.id}`,
      method,
      method === "PATCH" ? { altText: "Wrong parent" } : undefined,
      "ADMIN",
      404,
    );
  await request(`/products/${p.id}/images`, "GET", undefined, "SELLER_B", 404);
  await request(
    `/products/${p.id}/images/${i.id}`,
    "GET",
    undefined,
    "SELLER_B",
    404,
  );
  await request(
    `/products/${p.id}/images`,
    "POST",
    { imageUrl: "https://example.invalid/denied.png" },
    "SELLER_A",
    403,
  );
  await request(
    `/products/${p.id}/images`,
    "GET",
    undefined,
    "WAREHOUSE_STAFF",
    403,
  );
  await request(`/products/${p.id}`, "PATCH", { active: false });
  await request(
    `/products/${p.id}/images/${i.id}`,
    "PATCH",
    { altText: "Inactive" },
    "ADMIN",
    409,
  );
  await request(
    `/products/${p.id}/images/${i.id}`,
    "DELETE",
    undefined,
    "ADMIN",
    409,
  );
});

test("primary-image changes and deletion keep one cover and record both cover IDs", async () => {
  // Check cover replacement and its audit trail through demotion, deletion, and an empty gallery.
  const p = await product(),
    a = await image(p),
    b = await image(p);
  await request(`/products/${p.id}/images/${a.id}`, "PATCH", {
    isPrimary: false,
  });
  assert.equal((await request(`/products/${p.id}/images`)).rows[0].id, b.id);
  await request(`/products/${p.id}/images/${b.id}`, "DELETE");
  assert.equal((await request(`/products/${p.id}/images`)).rows[0].id, a.id);
  const audit = await db.auditLog.findFirst({
    where: {
      tableName: "product_images",
      recordId: b.id,
      actionType: "PRODUCT_IMAGE_DELETED",
    },
    orderBy: { id: "desc" },
  });
  assert.equal(audit.oldValues.primaryImageId, b.id);
  assert.equal(audit.newValues.primaryImageId, a.id);
  await request(
    `/products/${p.id}/images/${a.id}`,
    "PATCH",
    { isPrimary: false },
    "ADMIN",
    409,
  );
  await request(`/products/${p.id}/images/${a.id}`, "DELETE");
  assert.equal((await request(`/products/${p.id}/images`)).total, 0);
  assert.equal((await image(p)).isPrimary, true);
});

test("duplicate URL failures roll back cover selection and success audit writes", async () => {
  // A failed URL update must restore the previous cover and must not create a success audit event.
  const p = await product(),
    a = await image(p),
    b = await image(p, { isPrimary: true });
  const before = await db.auditLog.count({
    where: { tableName: "product_images", recordId: { in: [a.id, b.id] } },
  });
  await request(
    `/products/${p.id}/images/${a.id}`,
    "PATCH",
    { imageUrl: b.imageUrl, isPrimary: true },
    "ADMIN",
    409,
  );
  assert.equal((await request(`/products/${p.id}/images`)).rows[0].id, b.id);
  assert.equal(
    await db.auditLog.count({
      where: { tableName: "product_images", recordId: { in: [a.id, b.id] } },
    }),
    before,
  );
});

test("concurrent image additions and cover changes respect gallery bounds", async () => {
  // Competing requests share a transaction lock, preserving the gallery cap and one-primary invariant.
  const p = await product();
  for (let n = 0; n < 19; n++) await image(p);
  const responses = await Promise.all(
    [0, 1].map((n) =>
      call(`/products/${p.id}/images`, {
        method: "POST",
        role: "OFFICE_STAFF",
        body: { imageUrl: `https://example.invalid/${p.id}-race-${n}.png` },
      }),
    ),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
  const rows = (await request(`/products/${p.id}/images`)).rows;
  assert.equal(rows.length, 20);
  await Promise.all(
    rows.slice(0, 2).map((i) =>
      request(`/products/${p.id}/images/${i.id}`, "PATCH", {
        isPrimary: true,
      }),
    ),
  );
  assert.equal(
    await db.productImage.count({
      where: { productId: p.id, isPrimary: true },
    }),
    1,
  );
});

test("database keys reject cross-owner classification and a second primary image", async () => {
  // Direct writes verify that foreign-key and unique-index protection also exists below the service layer.
  const c = await category(),
    foreign = await category({ ownerId: ownerB.id }),
    p = await product(),
    i = await image(p);
  // Check database constraints as well as service validation, without changing existing ledger rows.
  await assert.rejects(
    () =>
      db.product.update({
        where: { id: p.id },
        data: { categoryId: foreign.id },
      }),
    (e) => e.code === "P2003",
  );
  await assert.rejects(
    () =>
      db.productCategory.create({
        data: { ownerId: ownerB.id, parentId: c.id, categoryName: key() },
      }),
    (e) => e.code === "P2003",
  );
  await assert.rejects(
    () =>
      db.productImage.create({
        data: {
          productId: p.id,
          imageUrl: "https://example.invalid/second-cover.png",
          isPrimary: true,
        },
      }),
    (e) => e.code === "P2002",
  );
  assert.equal((await request(`/products/${p.id}/images`)).rows[0].id, i.id);
});

test("custom seller write grants and revoked editor permissions cannot bypass service checks", async () => {
  // Verify live authorization, including a mistakenly expanded external seller role, and restore fixture grants.
  const p = await product(),
    seller = await db.role.findUniqueOrThrow({ where: { roleName: "SELLER" } }),
    office = await db.role.findUniqueOrThrow({
      where: { roleName: "OFFICE_STAFF" },
    });
  const permission = await db.permission.findUniqueOrThrow({
    where: { permissionName: "products.update" },
  });
  await db.rolePermission.create({
    data: { roleId: seller.id, permissionId: permission.id },
  });
  try {
    await request(
      `/products/${p.id}/images`,
      "POST",
      { imageUrl: "https://example.invalid/forbidden.png" },
      "SELLER_A",
      403,
    );
    await request(
      "/product-categories",
      "POST",
      { ownerId: ownerA.id, categoryName: key() },
      "SELLER_A",
      403,
    );
  } finally {
    await db.rolePermission.delete({
      where: {
        roleId_permissionId: { roleId: seller.id, permissionId: permission.id },
      },
    });
  }
  // Recheck current permissions inside a transaction rather than trusting login-time grants.
  await db.rolePermission.delete({
    where: {
      roleId_permissionId: { roleId: office.id, permissionId: permission.id },
    },
  });
  try {
    await request(
      `/products/${p.id}/images`,
      "POST",
      { imageUrl: "https://example.invalid/revoked.png" },
      "OFFICE_STAFF",
      403,
    );
  } finally {
    await db.rolePermission.create({
      data: { roleId: office.id, permissionId: permission.id },
    });
  }
});

test("classification and images do not change a received product's identity or stock ledger", async () => {
  // Use a real receiving and putaway result to prove descriptive edits do not alter stock accounting.
  const f = await fixture();
  await ready(f);
  const t = await task(f);
  await ok(
    `/putaway-tasks/${t.id}/complete`,
    "POST",
    completion(f, t),
    "WAREHOUSE_STAFF",
  );
  const movements = await db.stockMovement.count({
    where: { productId: f.product.id },
  });
  const c = await category();
  await request(`/products/${f.product.id}`, "PATCH", { categoryId: c.id });
  await image(f.product);
  assert.equal(await stock(f), 10);
  assert.equal(
    await db.stockMovement.count({ where: { productId: f.product.id } }),
    movements,
  );
  await request(
    `/products/${f.product.id}`,
    "PATCH",
    { sku: key() },
    "ADMIN",
    409,
  );
});

test("catalog metadata survives damage review and return cancellation after integrating main", async () => {
  // Store real stock first so both modules refer to the same persisted product and balance.
  const f = await fixture();
  await ready(f);
  const t = await task(f);
  await ok(
    `/putaway-tasks/${t.id}/complete`,
    "POST",
    completion(f, t),
    "WAREHOUSE_STAFF",
  );
  const c = await category();
  await request(`/products/${f.product.id}`, "PATCH", { categoryId: c.id });
  const cover = await image(f.product);
  const balance = await db.inventoryBalance.findFirstOrThrow({
    where: { productId: f.product.id },
  });
  // Reviewing a rejected report must retain the product's category, gallery, and original stock.
  const damage = await request(
    "/damage-reports",
    "POST",
    {
      balanceId: balance.id,
      source: "AVAILABLE",
      quantity: 1,
      reason: "Integration review",
    },
    "OFFICE_STAFF",
    201,
  );
  await request(
    `/damage-reports/${damage.id}/reject`,
    "POST",
    { remarks: "No physical damage" },
    "SUPERVISOR",
  );
  const reportPage = await request(
    "/damage-reports",
    "GET",
    undefined,
    "SELLER_A",
  );
  assert.ok(
    reportPage.rows.some(
      (row) => row.id === damage.id && row.balance.product.categoryId === c.id,
    ),
  );
  // Cancel a return as its requester: this checks the new product/warehouse relations without receiving stock.
  const returned = await request(
    "/returns",
    "POST",
    {
      ownerId: ownerA.id,
      warehouseId: f.wh.id,
      productId: f.product.id,
      quantity: 1,
      reason: "Integration return",
    },
    "OFFICE_STAFF",
    201,
  );
  await request(`/returns/${returned.id}/cancel`, "POST", {}, "OFFICE_STAFF");
  const returnPage = await request("/returns", "GET", undefined, "SELLER_A");
  assert.ok(
    returnPage.rows.some(
      (row) => row.id === returned.id && row.product.categoryId === c.id,
    ),
  );
  const stored = await request(`/products/${f.product.id}`);
  assert.equal(stored.category.id, c.id);
  assert.equal(stored.images[0].id, cover.id);
  assert.equal(await stock(f), 10);
});
