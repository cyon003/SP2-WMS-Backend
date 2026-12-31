import assert from "node:assert/strict";
import { test } from "node:test";
import {
  imageBody,
  imageQuery,
  query,
  schemas,
} from "../dist/master-data/validation.js";

test("image URLs normalize web addresses and reject executable or credential-bearing input", () => {
  // Canonical forms prevent duplicate links without requiring a remote download.
  assert.equal(
    imageBody.parse({ imageUrl: " HTTPS://Images.Example.invalid:443/a.jpg " })
      .imageUrl,
    "https://images.example.invalid/a.jpg",
  );
  for (const imageUrl of [
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "file:///tmp/a.png",
    "ftp://example.invalid/a.png",
    "https://user:secret@example.invalid/a.png",
    "not-a-url",
    "https://example.invalid/" + "x".repeat(2048),
  ]) {
    assert.throws(() => imageBody.parse({ imageUrl }));
  }
});
test("image metadata accepts clearing alternative text but rejects unknown fields and invalid ordering", () => {
  // Nullable descriptions can be cleared without weakening URL or ordering validation.
  assert.equal(
    imageBody.parse({
      imageUrl: "https://example.invalid/a.png",
      altText: null,
    }).altText,
    null,
  );
  // Image metadata cannot be used to change product ownership or inventory.
  for (const extra of [
    { ownerId: 1 },
    { quantityOnHand: 5 },
    { sortOrder: -1 },
    { sortOrder: 1.5 },
    { isPrimary: "true" },
  ])
    assert.throws(() =>
      imageBody.parse({ imageUrl: "https://example.invalid/a.png", ...extra }),
    );
});
test("category input stays strict and uses numeric owner and parent IDs", () => {
  // Body IDs are JSON numbers; category names are trimmed before they reach storage.
  const valid = { ownerId: 1, categoryName: "  Cosmetics  ", parentId: null };
  assert.equal(
    schemas["product-categories"].parse(valid).categoryName,
    "Cosmetics",
  );
  for (const patch of [
    { ownerId: "1" },
    { parentId: 0 },
    { categoryName: " " },
    { products: [] },
    { active: "false" },
  ])
    assert.throws(() =>
      schemas["product-categories"].parse({ ...valid, ...patch }),
    );
});
test("classification filters distinguish omitted IDs, roots and unclassified products", () => {
  // URL query strings need an explicit spelling for null because they are not JSON bodies.
  assert.equal(query.parse({ parentId: "null" }).parentId, null);
  assert.equal(query.parse({ categoryId: "null" }).categoryId, null);
  assert.equal(query.parse({ categoryId: "12" }).categoryId, 12);
  assert.equal(query.parse({}).categoryId, undefined);
  for (const value of ["0", "-1", "abc", ["1", "2"]])
    assert.throws(() => query.parse({ parentId: value }));
  assert.throws(() => imageQuery.parse({ ownerId: "1" }));
});
