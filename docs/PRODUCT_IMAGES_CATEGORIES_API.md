# Product Images & Categories: Issue #51

Base URL: `/api`. Use the existing authenticated product API and Bearer sessions. This backend feature stores client/BigSeller **image URLs**, as requested. It does not upload, download, proxy, or delete remote files.

## Permissions and ownership

- Category and image reads require `products.read`. Seller collections and totals contain only their authorized owners; foreign detail IDs return 404.
- Category and image mutations require `products.update` and an internal user. Administrator and Office Staff receive this through existing roles. Sellers remain read-only even if a custom grant includes that permission.
- Product creation still requires `products.create`. Warehouse Staff receives no new master-data grants.
- Mutations use the existing warehouse-then-security lock order, recheck current sessions/permissions, and insert audit records in the same transaction. Stock and barcode rules remain unchanged.

## Categories

| Method | Path                      | Behavior                                      |
| ------ | ------------------------- | --------------------------------------------- |
| GET    | `/product-categories`     | Paginated, owner-scoped collection            |
| GET    | `/product-categories/:id` | Visible category detail                       |
| POST   | `/product-categories`     | Create a category; returns 201                |
| PATCH  | `/product-categories/:id` | Update a nonempty subset, archive, or restore |

JSON examples use strict JSON, which does not support comments. Field explanations follow the examples. Replace the numeric IDs with actual API results.

```json
{
  "ownerId": 1,
  "categoryName": "Beauty",
  "description": "Beauty products",
  "parentId": null
}
```

`ownerId` identifies the existing Product Owner. `categoryName` is trimmed, nonempty, and at most 150 characters; optional `description` accepts up to 4000 characters or null. `parentId: null` creates a root. Supply an active same-owner parent ID for a child. Existing clients can omit `parentId`. `active` defaults to true.

Names are case-insensitively unique among siblings, including root categories, within one owner. Different owners or parent branches can reuse a label. Category owner cannot change. Self-parenting, indirect cycles, foreign parents and inactive parents are rejected.

Lists accept the existing `page`, `pageSize`, `search`, `active`, `sortBy`, and `sortOrder` conventions, plus `ownerId` and `parentId`. Use `parentId=null` for roots; omit it for all levels. Sort by `id` or `categoryName`. For example:

`GET /api/product-categories?ownerId=1&parentId=null&search=beauty&pageSize=25`

Responses retain `{ "rows": [], "total": 0, "page": 1, "pageSize": 25 }`. Detail and mutations return the category object, including `id`, `ownerId`, `categoryName`, `parentId`, `active`, `description`, `createdAt`, and `updatedAt`.

Archive with PATCH `{ "active": false }`; there is no category DELETE. Archival is blocked while active products or active child categories reference the node. Inactive products keep their historical category, and reactivation requires an active category. Move/detach or deactivate dependants first. Restoring a category uses `{ "active": true }`.

## Product classification and reads

POST/PATCH `/products` accepts optional `categoryId`; PATCH uses `/products/:id` as before.

```json
{ "categoryId": 2 }
```

This assigns an active category belonging to the product's owner. Set `categoryId` to null to clear classification. Existing products migrate with null classification. Reads through `/products` and `/products/:id` now add `categoryId`, a nullable `category` object, and ordered `images` without changing the existing fields or collection envelope.

Filter with `GET /api/products?categoryId=2`, or `categoryId=null` for uncategorized products. These filters remain within the caller's seller scope. Other master resources reject category/parent filters. Category/image metadata can change on a referenced active product without changing SKU, tracking settings, allocations, balances, or movements.

## Image URL gallery

| Method | Path                            | Behavior                                                      |
| ------ | ------------------------------- | ------------------------------------------------------------- |
| GET    | `/products/:id/images`          | Paginated gallery, cover first                                |
| GET    | `/products/:id/images/:imageId` | Image belonging to that visible product                       |
| POST   | `/products/:id/images`          | Add one URL; returns 201                                      |
| PATCH  | `/products/:id/images/:imageId` | Update a nonempty subset                                      |
| DELETE | `/products/:id/images/:imageId` | Remove the saved link; returns `{ "id": 1, "deleted": true }` |

```json
{
  "imageUrl": "https://images.example.invalid/product-front.jpg",
  "altText": "Front of the product",
  "sortOrder": 0,
  "isPrimary": true
}
```

`imageUrl` is an HTTP/HTTPS URL, at most 2048 characters after normalization. Usernames/passwords in URLs and executable/file/data schemes are rejected. The server does not fetch the URL. `altText` is optional, at most 255 characters, and can be cleared with null. `sortOrder` is an optional nonnegative 32-bit integer. Omitted order defaults to the current gallery count. An identical normalized URL cannot occur twice within a product.

A product supports up to 20 image links so embedded gallery responses stay bounded. The first image becomes primary. Selecting `isPrimary: true` demotes the previous cover atomically. Demoting the current primary with false selects the next image, or returns 409 when it is the only image. Deleting a primary promotes the next remaining image; deleting the last leaves an empty gallery. Order is primary first, then `sortOrder`, then ID.

Gallery lists accept only `page` and `pageSize`, with the existing bounds of 1–100000 and 1–100. Details and mutations reject query parameters; DELETE accepts no body or an empty object. Unknown body fields are rejected. Inactive products cannot have their galleries changed. All image operations verify both product and image IDs, preventing accidental cross-product changes.

Example cover selection: PATCH `/api/products/1/images/2` with `{ "isPrimary": true }`.

Audit events are `PRODUCT_IMAGE_CREATED`, `PRODUCT_IMAGE_UPDATED`, and `PRODUCT_IMAGE_DELETED` on `product_images`. Before/after image metadata and old/new primary-image IDs capture cover changes. Category events use existing `MASTER_CREATED` / `MASTER_UPDATED` events on `product_categories`. Failed mutations roll back both metadata and success audits.

## Errors and migration

Existing error envelopes and HTTP codes apply: 401 unauthenticated, 403 permission/seller mutation denial, 404 hidden/missing nested records, 409 duplicate/in-use/cycle/gallery conflicts, 422 invalid fields or inactive/foreign assignment targets, and 413 over the existing 16 KB JSON-body limit.

Migration `20261230010000_product_images_categories` adds two tables, owner-qualified category foreign keys, sibling-name/primary-image indexes, and a nullable product category column. Existing migration files remain unchanged. Generated Prisma types reflect the new schema. Apply migration 17 only after the target has completed the existing 16-migration lineage. The documented older warehouse upgrade restrictions still apply; see [database reconciliation](DATABASE_RECONCILIATION_REPORT.md). No production cutover is part of this issue.

For isolated verification run `npm test` and `npm run test:product-catalog`. The integration command requires the existing password-free `STAGE3_DATABASE_URL` on loopback port 55438 and accepts PostgreSQL credentials through the process environment. Do not target the demo/development database with fixture suites. The migration regression also rehearses a populated 16-to-17 upgrade and compares the original values.

After integrating PR #60, the combined branch contains 18 migrations and 51 application tables. The catalog migration is also verified when the later-dated damage/return migration was already applied; existing return records are preserved. See [integration verification](PRODUCT_IMAGES_CATEGORIES_IMPLEMENTATION_REPORT.md#pr-59-integration-verification-31-december-2026).
