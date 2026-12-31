# API inventory

Mounted method and path pairs from the production Express app. Source paths are relative to src. Refer to the module API guides for payloads.

## auth/http

- `POST /api/auth/login`
- `POST /api/auth/refresh`
- `POST /api/auth/logout`
- `POST /api/auth/logout-all`
- `GET /api/auth/me`
- `POST /api/auth/change-password`
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`
- `GET /api/users`
- `POST /api/users`
- `GET /api/users/:id`
- `PATCH /api/users/:id`
- `PATCH /api/users/:id/status`
- `PUT /api/users/:id/roles`
- `GET /api/users/:id/owners`
- `PUT /api/users/:id/owners`
- `POST /api/users/:id/reset-password`
- `GET /api/roles`
- `GET /api/roles/:id`
- `POST /api/roles`
- `PATCH /api/roles/:id`
- `PUT /api/roles/:id/permissions`
- `GET /api/permissions`
- `GET /api/owners`
- `GET /api/security-audit`

## master-data/http

- `GET /api/sellers`
- `GET /api/sellers/:id`
- `POST /api/sellers`
- `PATCH /api/sellers/:id`
- `GET /api/products`
- `GET /api/products/:id`
- `POST /api/products`
- `PATCH /api/products/:id`
- `GET /api/warehouses`
- `GET /api/warehouses/:id`
- `POST /api/warehouses`
- `PATCH /api/warehouses/:id`
- `GET /api/zones`
- `GET /api/zones/:id`
- `POST /api/zones`
- `PATCH /api/zones/:id`
- `GET /api/locations`
- `GET /api/locations/:id`
- `POST /api/locations`
- `PATCH /api/locations/:id`
- `GET /api/product-units`
- `GET /api/products/:id/barcodes/:barcodeId`
- `GET /api/products/:id/barcodes`
- `POST /api/products/:id/barcodes`
- `PATCH /api/products/:id/barcodes/:barcodeId`
- `GET /api/warehouses/:id/zones`
- `GET /api/warehouses/:id/locations`
- `GET /api/zones/:id/locations`

## stage3/http

- `POST /api/receipts`
- `GET /api/receipts`
- `GET /api/receipts/:id`
- `PATCH /api/receipts/:id`
- `POST /api/receipts/:id/assign`
- `POST /api/receipts/:id/receive`
- `POST /api/receipts/:id/inspect`
- `POST /api/receipt-items/:id/review`
- `POST /api/receipts/:id/complete`
- `POST /api/receipts/:id/cancel`
- `GET /api/receipts/:id/product-lookup`
- `POST /api/putaway-tasks`
- `GET /api/putaway-tasks`
- `GET /api/putaway-tasks/:id`
- `POST /api/putaway-tasks/:id/assign`
- `POST /api/putaway-tasks/:id/complete`

## routes/receiving.routes

- `GET /api/receiving`
- `GET /api/receiving/inbound-requests`
- `POST /api/receiving/inbound-requests`
- `GET /api/receiving/inbound-requests/:requestId`
- `PATCH /api/receiving/inbound-requests/:requestId`
- `GET /api/receiving/inbound-requests/:requestId/history`
- `POST /api/receiving/inbound-requests/:requestId/submit`
- `POST /api/receiving/inbound-requests/:requestId/approve`
- `POST /api/receiving/inbound-requests/:requestId/reject`
- `GET /api/receiving/goods-receipts`
- `POST /api/receiving/goods-receipts`
- `GET /api/receiving/goods-receipts/:receiptId`
- `GET /api/receiving/goods-receipts/:receiptId/items/:itemId`
- `PUT /api/receiving/goods-receipts/:receiptId/items/:itemId/inspection`
- `GET /api/receiving/approvals`

## routes/notification.routes

- `GET /api/notifications`
- `PATCH /api/notifications/read-all`
- `GET /api/notifications/:notificationId`
- `PATCH /api/notifications/:notificationId/read`

## fulfillment/http

- `GET /api/picking/tasks`
- `GET /api/picking/tasks/:id`
- `POST /api/picking/tasks`
- `GET /api/packing/sessions`
- `GET /api/packing/sessions/:id`
- `POST /api/packing/sessions`
- `POST /api/picking/tasks/:id/assign`
- `POST /api/picking/tasks/:id/start`
- `POST /api/picking/tasks/:id/confirm`
- `POST /api/picking/tasks/:id/shortage`
- `POST /api/picking/tasks/:id/review`
- `POST /api/picking/tasks/:id/complete`
- `POST /api/packing/sessions/:id/confirm`
- `POST /api/packing/sessions/:id/complete`
- `GET /api/orders/:id/parcels`

## orders/http

- `GET /api/orders`
- `GET /api/orders/:id`
- `GET /api/orders/:id/history`
- `GET /api/orders/:id/allocations`
- `GET /api/orders/:id/availability`
- `POST /api/orders`
- `PATCH /api/orders/:id`
- `POST /api/orders/:id/allocate`
- `POST /api/orders/:id/prepare`
- `POST /api/orders/:id/cancel`

## adjustments/http

- `GET /api/inventory/adjustments`
- `GET /api/inventory/adjustments/:id`
- `POST /api/inventory/adjustments`
- `PATCH /api/inventory/adjustments/:id`
- `POST /api/inventory/adjustments/:id/approve`
- `POST /api/inventory/adjustments/:id/reject`
- `POST /api/inventory/adjustments/:id/cancel`

## stage3/inventory-http

- `GET /api/inventory`
- `GET /api/inventory/summary`
- `GET /api/inventory/products/:productId`
- `GET /api/inventory/expiry`
- `GET /api/inventory/expiry/summary`
- `GET /api/inventory/lots`
- `GET /api/inventory/lots/:id`
- `GET /api/inventory/movements`
- `GET /api/inventory/movements/:id`
- `GET /api/inventory/transfers`
- `POST /api/inventory/transfers`
- `GET /api/inventory/:id`

## Product catalog extension (master-data/http, Issue #51)

- `GET /api/product-categories`
- `GET /api/product-categories/:id`
- `POST /api/product-categories`
- `PATCH /api/product-categories/:id`
- `GET /api/products/:id/images`
- `GET /api/products/:id/images/:imageId`
- `POST /api/products/:id/images`
- `PATCH /api/products/:id/images/:imageId`
- `DELETE /api/products/:id/images/:imageId`

Product reads additionally expose category and image metadata. See [the catalog guide](PRODUCT_IMAGES_CATEGORIES_API.md) for ownership, filters and gallery rules.

## Infrastructure

- `GET /api/health`
- `GET /api/db-health`
- `GET /api/ai-health`
