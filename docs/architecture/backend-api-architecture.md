# SiamHub WMS — Backend API Architecture & Technical Design

**Project:** Senior Project 2 — SiamHub Warehouse Management System (WMS)  
**Repository:** `SP2-WMS-Backend`  
**Document Status:** Technical Architecture Baseline & Design Specification  
**Database Foundation:** PostgreSQL 17 (`31 / 31` ERD Tables Implemented & Verified)

---

## Status Legend

Throughout this specification, every architectural element is explicitly categorized to distinguish completed work from planned design and open technical decisions:

| Tag | Meaning |
| :--- | :--- |
| **`[EXISTING]`** | Implemented, verified, and merged in the current `SP2-WMS-Backend` codebase. |
| **`[PROPOSED]`** | Recommended architectural design for upcoming backend API milestones (not yet implemented in code). |
| **`[PENDING APPROVAL]`** | Specific technical choice or minor schema addition requiring project-owner confirmation before coding. |
| **`[FUTURE / OPTIONAL]`** | Planned later-phase enhancement or optional external integration; not required for core WMS operation. |

---

## 1. Introduction and System Architecture

### 1.1 Purpose & System Boundaries

**SiamHub WMS** is a standalone, multi-owner Warehouse Management System engineered to manage end-to-end fulfillment operations—from Product Owner catalog onboarding and inbound goods receiving to bin-level inventory tracking, FEFO/FIFO stock allocation, Android PDA guided picking, scale-verified packing, and courier dispatch handover.

**Core architectural boundaries:**
1. **Standalone Platform (`[EXISTING]`):** SiamHub WMS operates strictly on its own backend (`SP2-WMS-Backend`), frontend (`SP2-WMS-Frontend`), and dedicated PostgreSQL 17 database (`siamhub_wms`). It does **not** modify, share a database with, or depend on SiamHub's existing public website.
2. **Multi-Client Support (`[PROPOSED]`):** The API serves two primary first-party client surfaces:
   - **Web Application (`SP2-WMS-Frontend`):** Used by Administrators, Warehouse Managers, Warehouse Staff (desktop packing/receiving stations), and external Product Owners (catalog upload, inventory visibility, order tracking).
   - **Android PDA Handheld Devices:** Used on the warehouse floor by Warehouse Staff for barcode-driven receiving, putaway, location verification, picking, and courier parcel scanning.
3. **Optional External Ecosystem (`[FUTURE / OPTIONAL]`):** Third-party seller tools such as **BigSeller** are treated strictly as optional import/export data sources—never as hard runtime dependencies.

### 1.2 High-Level System Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        WEB["Web Portal (SP2-WMS-Frontend) - Admin, Manager, Staff, Product Owner"]
        PDA["Android PDA Scanners - Warehouse Floor Operations"]
    end

    subgraph Backend["SiamHub WMS Backend (Node.js 26 + Express 5 + TypeScript 7)"]
        HTTP["Node.js HTTP Server (:5050) [EXISTING]"]
        MW["Express HTTP Pipeline - Helmet, CORS, Auth, RBAC, Tenant, Zod [PROPOSED]"]
        REST["Express 5 REST API - Health [EXISTING] + /api/v1 Modules [PROPOSED]"]
        WSAUTH["Socket.IO Handshake Auth Middleware (io.use) [PROPOSED]"]
        WS["Socket.IO Real-Time Gateway [EXISTING] + Floor Rooms [PROPOSED]"]
        SVC["Domain Services & Transactional Logic (Prisma + Audit) [PROPOSED]"]
    end

    subgraph DataAndAI["Local Infrastructure (Docker Compose) [EXISTING]"]
        PG[("PostgreSQL 17 (siamhub_wms) - 31 WMS ERD Tables (:5433)")]
        AI["Python FastAPI AI Microservice (:8000 /health, /analyze)"]
    end

    subgraph External["External / Optional Sources [FUTURE / OPTIONAL]"]
        CSV["CSV / XLSX Batch Uploads (Catalog & Order Imports)"]
        BS["BigSeller Export / Optional Adapter (Decoupled, Non-Blocking)"]
    end

    WEB <-->|"HTTPS JSON"| HTTP
    PDA <-->|"HTTPS JSON (Bearer JWT + PIN)"| HTTP
    WEB <-->|"WebSocket Handshake"| HTTP
    PDA <-->|"WebSocket Handshake"| HTTP
    HTTP -->|"HTTP Requests"| MW
    MW --> REST
    HTTP -->|"Socket.IO Upgrade"| WSAUTH
    WSAUTH --> WS
    REST --> SVC
    WS <--> SVC
    SVC <-->|"Prisma 7 + @prisma/adapter-pg"| PG
    SVC <-->|"Internal HTTP (fetch)"| AI
    CSV -.->|"File Upload"| HTTP
    BS -.->|"Optional Import"| HTTP
```

---

## 2. Current Backend Technology Stack

All entries below were verified directly against [package.json](../../package.json), [tsconfig.json](../../tsconfig.json), [prisma.config.ts](../../prisma.config.ts), and [compose.yaml](../../compose.yaml).

### 2.1 Installed & Verified Stack (`[EXISTING]`)

| Layer | Technology | Installed Version | Role in `SP2-WMS-Backend` |
| :--- | :--- | :--- | :--- |
| **Runtime** | Node.js (ESM `"type": "module"`) | `v26.3.0` (`@types/node ^26.6.6`) | Asynchronous server runtime with native `fetch` and `node:crypto` |
| **Language** | TypeScript (`NodeNext`) | `^7.0.2` | Strict static typing (`strict: true`, source maps enabled) |
| **Web Framework** | Express | `^5.3.0` | HTTP routing, native Promise/async error forwarding, JSON parsing |
| **ORM & Query Layer** | Prisma ORM + `@prisma/adapter-pg` + `pg` | `^7.10.1` / `^8.23.1` | Type-safe ESM Prisma Client (`src/generated/prisma`) over `pg` pool |
| **Database** | PostgreSQL (Docker `postgres:17`) | `17` | Relational ACID storage (`localhost:5433`, 31 ERD tables, 48 FKs) |
| **Real-Time** | Socket.IO | `^4.8.4` | WebSocket server attached to Node `http.Server` |
| **Validation** | Zod | `^4.6.7` | Runtime request payload, query, parameter, and env schema validation |
| **HTTP Security** | Helmet + CORS | `^8.3.0` / `^2.8.6` | Security response headers and origin access control |
| **Dev Runner** | `tsx` | `^4.23.15` | TypeScript watch-mode execution (`npm run dev`) |
| **AI Microservice** | Python FastAPI + Uvicorn (Docker) | FastAPI `1.0.0` app | Separate container (`127.0.0.1:8000`) for future AI warehouse assistance |

### 2.2 Additional Packages Under Consideration (`[PENDING APPROVAL]`)

No additional packages have been installed yet. Depending on implementation choices in upcoming milestones:

| Capability | Zero-Dependency / Native Option | External Package Option | Needed In |
| :--- | :--- | :--- | :--- |
| **Password & PIN Hashing** | Node built-in `node:crypto` (`scrypt` + `timingSafeEqual`) | `argon2` or `bcryptjs` | Milestone 1 (Auth) |
| **JWT Signing/Verification** | Node `node:crypto` HMAC-SHA256 helper | `jose` (pure ESM, zero transitive deps) | Milestone 1 (Auth) |
| **API Rate Limiting** | Lightweight in-memory token bucket middleware | `express-rate-limit` | Milestone 1 (Auth/PIN protection) |
| **Multipart File Upload & XLSX** | Built-in CSV stream parser (CSV only) | `multer` + `csv-parse` / `exceljs` | Milestone 2 & 4 (Imports) |
| **Automated API Testing** | Node built-in `node:test` + `fetch` | `vitest` + `supertest` | Milestone 1–5 (Testing) |

---

## 3. Repository Structure: Existing vs. Proposed

### 3.1 Current Repository Structure (`[EXISTING]`)

```text
SP2-WMS-Backend/
├── ai-service/                  # Python FastAPI container (/health, /analyze stub)
├── prisma/
│   ├── schema.prisma            # Complete 31-table WMS schema
│   └── migrations/              # 6 applied migrations (init + Stages 1–5)
├── prisma.config.ts             # Prisma 7 CLI datasource config
├── compose.yaml                 # PostgreSQL 17 (:5433) + FastAPI (:8000)
├── src/
│   ├── app.ts                   # Express 5 app + /api/health, /api/db-health, /api/ai-health
│   ├── server.ts                # HTTP server + Socket.IO initialization (:5050)
│   ├── generated/prisma/        # Generated ESM Prisma Client & model types
│   ├── lib/
│   │   └── prisma.ts            # PrismaClient singleton with PrismaPg adapter
│   └── services/
│       └── ai.service.ts        # FastAPI /health client check
├── package.json
└── tsconfig.json
```

### 3.2 Proposed Modular Backend Structure (`[PROPOSED]`)

To scale cleanly across 31 database tables without creating monolithic route files, business capabilities are organized into **domain modules** while preserving all existing entrypoints:

```text
SP2-WMS-Backend/
├── docs/
│   └── architecture/
│       └── backend-api-architecture.md   # This document
├── prisma/
│   ├── schema.prisma                     # [EXISTING] 31-table schema
│   ├── migrations/                       # [EXISTING] Applied migrations
│   └── seed.ts                           # [PROPOSED] Idempotent RBAC & bootstrap admin seed
└── src/
    ├── app.ts                            # [EXISTING + EXTEND] Mounts /api/v1 router & error handler
    ├── server.ts                         # [EXISTING + EXTEND] HTTP + authenticated Socket.IO rooms
    ├── config/
    │   └── env.ts                        # [PROPOSED] Zod-validated environment configuration
    ├── common/
    │   ├── errors/
    │   │   └── app-error.ts              # [PROPOSED] Typed operational error classes
    │   ├── responses/
    │   │   └── api-response.ts           # [PROPOSED] Standardized JSON response helpers
    │   └── types/
    │       └── express.d.ts              # [PROPOSED] Express Request augmentation (req.user, req.requestId)
    ├── lib/
    │   ├── prisma.ts                     # [EXISTING] PrismaClient singleton
    │   ├── crypto.ts                     # [PROPOSED] Password & floor PIN hashing utilities
    │   └── jwt.ts                        # [PROPOSED] Access/refresh JWT utilities
    ├── middlewares/
    │   ├── request-context.middleware.ts # [PROPOSED] Request ID & structured request timing
    │   ├── rate-limit.middleware.ts      # [PROPOSED] Brute-force protection for login & PIN endpoints
    │   ├── auth.middleware.ts            # [PROPOSED] JWT verification & active user check
    │   ├── rbac.middleware.ts            # [PROPOSED] Role & granular permission guards
    │   ├── tenant-scope.middleware.ts    # [PROPOSED] Product Owner data-isolation enforcement
    │   ├── validate.middleware.ts        # [PROPOSED] Zod schema validation (body, query, params)
    │   └── error.middleware.ts           # [PROPOSED] Express 5 centralized error & Prisma error mapper
    ├── services/
    │   ├── ai.service.ts                 # [EXISTING] FastAPI AI microservice client
    │   ├── audit.service.ts              # [PROPOSED] Transactional audit_logs writer
    │   └── realtime.service.ts           # [PROPOSED] Typed Socket.IO event emitter
    └── modules/                          # [PROPOSED] Feature-isolated domain modules
        ├── auth/                         # Login, refresh, logout, profile, PDA PIN setup/verify
        ├── users/                        # User provisioning, status management, role assignment
        ├── rbac/                         # Roles & Permissions read/admin management
        ├── approvals/                    # Generic approval_requests review workflow
        ├── owners/                       # Product_Owners & Online_Stores management
        ├── products/                     # Products, Product_Barcodes & catalog import
        ├── warehouses/                   # WAREHOUSES, WAREHOUSE_ZONES & STORAGE_LOCATIONS
        ├── receiving/                    # Goods_Receipts, Goods_Receipt_Items, Inventory_Lots & Putaway_Tasks
        ├── inventory/                    # Inventory_Balances & Stock_Movements queries/adjustments
        ├── orders/                       # import_batches, orders, order_items & stock_allocations
        ├── picking/                      # pick_tasks & pick_task_items (PDA scan & skip-approval flow)
        ├── packing/                      # packing_sessions, packing_items & parcels (weight verification)
        ├── handover/                     # handover_documents & handover_parcels (courier manifest)
        └── integrations/                 # [FUTURE / OPTIONAL] Decoupled BigSeller / CSV adapters
```

Each folder inside `src/modules/<module>/` follows a uniform 4-file contract (`[PROPOSED]`):
- `<module>.routes.ts` — Route definitions, middleware attachment (`requireAuth`, `requirePermission`, `validate`).
- `<module>.controller.ts` — HTTP extraction (`req.params`, `req.query`, `req.body`, `req.user`) and response formatting. No SQL/Prisma calls.
- `<module>.service.ts` — Domain rules, state-machine checks, `prisma.$transaction` orchestration, and `audit_logs` recording.
- `<module>.schema.ts` — Zod input schemas and inferred TypeScript DTOs.

---

## 4. Module Responsibilities & ERD Mapping

Every proposed module maps directly onto the verified **31-table** PostgreSQL schema:

| Module (`[PROPOSED]`) | Primary Responsibilities | Owned / Referenced ERD Tables | Client Surfaces |
| :--- | :--- | :--- | :--- |
| **`health`** *(in `app.ts` **`[EXISTING]`**)* | Liveness & readiness probes for Express, PostgreSQL, and FastAPI AI service | `SELECT 1` via Prisma | Ops, Docker, Web, PDA |
| **`auth`** | Email/password login, stateless JWT issuance, audited logout, PDA floor PIN setup/verification, 2FA readiness | `Users`, `User_Roles`, `Roles`, `Role_Permissions`, `Permissions`, `audit_logs` | Web, PDA |
| **`users` & `rbac`** | User lifecycle (`ACTIVE`/`SUSPENDED`), RBAC role/permission assignment | `Users`, `Roles`, `Permissions`, `User_Roles`, `Role_Permissions` | Web (Admin) |
| **`approvals`** | Unified supervisor/manager approval queue (product submissions, location scan skips, stock adjustments) | `approval_requests`, `audit_logs` | Web (Manager/Admin) |
| **`owners`** | Product Owner onboarding and marketplace store registration (`Shopee`, `Lazada`, `TikTok`, `BigSeller`) | `Product_Owners`, `Online_Stores` | Web (Admin, Product Owner) |
| **`products`** | SKU catalog CRUD, multi-barcode registration, owner CSV upload, submission for warehouse verification | `Products`, `Product_Barcodes`, `approval_requests` | Web (Owner, Staff), PDA (Scan lookup) |
| **`warehouses`** | Physical warehouse, zone, and scannable bin/rack (`location_code`) hierarchy & capacity management | `WAREHOUSES`, `WAREHOUSE_ZONES`, `STORAGE_LOCATIONS` | Web (Admin/Manager), PDA |
| **`receiving`** | Inbound GRN creation, barcode verification, lot/expiry capture, and putaway task generation/completion | `Goods_Receipts`, `Goods_Receipt_Items`, `Inventory_Lots`, `Putaway_Tasks` | Web, PDA |
| **`inventory`** | Real-time stock balances per `(product, location, lot)`, low-stock alerts (`min_stock_level`), stock transfers & movements ledger | `Inventory_Balances`, `Stock_Movements`, `Inventory_Lots` | Web (Owner, Staff), PDA |
| **`orders`** | Order batch import & manual order creation, FEFO/FIFO stock reservation (`stock_allocations`) | `import_batches`, `orders`, `order_items`, `stock_allocations`, `Inventory_Balances` | Web (Owner, Staff) |
| **`picking`** | Picker queue assignment, guided bin-to-bin PDA scanning, `location_scan_skipped` flagging & approval | `pick_tasks`, `pick_task_items`, `Stock_Movements`, `approval_requests` | PDA, Web (Manager) |
| **`packing`** | Packing station session, item barcode verification, multi-parcel creation, expected vs. actual scale weight check | `packing_sessions`, `packing_items`, `parcels` | Web (Packing Station), PDA |
| **`handover`** | Courier manifest creation, outbound parcel tracking barcode scan, vehicle sign-off & order completion | `handover_documents`, `handover_parcels`, `parcels`, `orders` | PDA, Web |
| **`integrations`** *(`FUTURE`)* | Optional external file/API translators converting external formats into internal WMS DTOs | Uses `products` & `orders` services | Web / Background Job |

---

## 5. API Versioning and Endpoint Conventions

### 5.1 Versioning Strategy

- **Existing Unversioned Operational Endpoints (`[EXISTING]` — Preserved as-is):**
  - `GET /api/health`
  - `GET /api/db-health`
  - `GET /api/ai-health`
- **Versioned Domain API Prefix (`[PROPOSED]`):**
  - All business domain routes mount under **`/api/v1/...`**.
  - Prefixing domain routes with `/api/v1` allows Android PDA APK releases and the React/Vite web frontend to evolve safely without breaking deployed handheld scanners if v2 endpoints are introduced in the future.

### 5.2 RESTful Naming & Query Conventions (`[PROPOSED]`)

- **Resource Nouns:** Lowercase plural kebab-case nouns (`/api/v1/product-owners`, `/api/v1/storage-locations`, `/api/v1/goods-receipts`, `/api/v1/putaway-tasks`, `/api/v1/pick-tasks`, `/api/v1/packing-sessions`, `/api/v1/handover-documents`).
- **Workflow Transitions:** Explicit state-transition sub-resources (`POST /api/v1/approvals/:id/approve`, `POST /api/v1/approvals/:id/reject`, `POST /api/v1/pick-tasks/:id/claim`, `POST /api/v1/packing-sessions/:id/complete`) rather than ambiguous generic `PATCH` payloads, ensuring every warehouse state transition is validated and audited cleanly.
- **PDA Scan Lookup Pattern:** Dedicated fast lookup queries (`GET /api/v1/products/by-barcode/:barcodeValue`, `GET /api/v1/storage-locations/by-code/:locationCode`) backed directly by PostgreSQL `@unique` B-tree indexes (`Product_Barcodes_barcode_value_key`, `STORAGE_LOCATIONS_location_code_key`) for sub-10ms handheld scanner feedback.
- **Standard List Query Parameters:**
  - Pagination: `?page=1&limit=20` (bounded max `limit=100` to protect PDA bandwidth and DB memory).
  - Sorting: `?sortBy=createdAt&sortOrder=desc`.
  - Filtering: `?status=PENDING&search=...` (with `ownerId` automatically injected/restricted for `PRODUCT_OWNER` callers).

---

## 6. Standard API Response and Error Formats

### 6.1 Success Envelope (`[EXISTING]` pattern extended to `[PROPOSED]`)

Existing health routes in [src/app.ts](../../src/app.ts) already return `{ "status": "success", ... }`. All `/api/v1` endpoints extend this exact convention consistently:

**Single Resource (`200 OK` / `201 Created`):**
```json
{
  "status": "success",
  "message": "Goods receipt created",
  "data": {
    "id": 42,
    "ownerId": 3,
    "referenceNo": "ASN-2026-0081",
    "status": "PENDING",
    "createdAt": "2026-12-01T08:00:00.000Z"
  }
}
```

**Paginated Collection (`200 OK`):**
```json
{
  "status": "success",
  "data": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "totalItems": 145,
    "totalPages": 8
  }
}
```

### 6.2 Error Envelope (`[PROPOSED]`)

All operational, validation, authentication, authorization, and database conflict errors return a deterministic JSON payload without stack traces or internal SQL/credential details in production:

```json
{
  "status": "error",
  "code": "INSUFFICIENT_AVAILABLE_STOCK",
  "message": "Available stock at location A-01-01-01 is insufficient for allocation",
  "errors": [
    {
      "field": "quantity",
      "message": "Requested 15, available 8"
    }
  ],
  "requestId": "req_01JDF9X2K3"
}
```

### 6.3 HTTP Status Code Mapping (`[PROPOSED]`)

| HTTP Status | Error `code` Examples | When Used |
| :---: | :--- | :--- |
| `200` / `201` | — | Successful read/mutation (`200`) or resource creation (`201`) |
| `400` | `VALIDATION_ERROR`, `INVALID_STATE_TRANSITION` | Malformed JSON, failed Zod schema validation, or illegal workflow transition |
| `401` | `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `INVALID_PIN` | Missing/expired JWT, invalid credentials, or failed floor PIN check |
| `403` | `FORBIDDEN`, `TENANT_ACCESS_DENIED`, `ACCOUNT_INACTIVE` | Caller lacks required RBAC permission, `Users.status !== 'ACTIVE'`, or accesses another owner's data |
| `404` | `RESOURCE_NOT_FOUND` | Target entity does not exist (or belongs to another tenant when masked) |
| `409` | `DUPLICATE_RESOURCE`, `CONCURRENT_STOCK_CONFLICT` | Prisma `P2002` unique violation (e.g. duplicate `[ownerId, sku]` or `barcode_value`) or FK `Restrict` block (`P2003`) |
| `422` | `LOT_REQUIRED_FOR_PRODUCT`, `WEIGHT_OUT_OF_TOLERANCE` | Valid syntax, but violates WMS domain business rule |
| `429` | `RATE_LIMIT_EXCEEDED` | Too many failed password or PIN attempts |
| `503` | `DATABASE_UNAVAILABLE`, `AI_SERVICE_UNAVAILABLE` | Downstream infrastructure unreachable (matches existing `/api/db-health` & `/api/ai-health`) |
| `500` | `INTERNAL_SERVER_ERROR` | Unexpected unhandled exception (logged internally with `requestId`) |

---

## 7. Authentication Architecture (`[PROPOSED]`)

Authentication is built directly on the Stage 1 `Users` table (`user_id`, `full_name`, `email`, `password_hash`, `pin_hash`, `status`, `created_at`, `two_factor_enabled`):

1. **Primary Account Authentication (Web & PDA Initial Login):**
   - Users authenticate with `email` + plaintext password against `Users.password_hash`.
   - Login immediately rejects any account where `Users.status !== "ACTIVE"` (e.g., `"SUSPENDED"` or `"INACTIVE"`).
2. **Warehouse Floor PIN Authentication (Android PDA & Shared Packing Stations):**
   - Warehouse floor workers wear gloves and operate shared packing terminals or rugged Android PDAs where typing full passwords repeatedly is slow and error-prone.
   - After an initial authenticated session is established, staff can configure a 4–6 digit numeric PIN (`Users.pin_hash`, nullable for Product Owners who do not work on the warehouse floor).
   - High-frequency or sensitive floor actions—such as unlocking an idle PDA session, confirming a `location_scan_skipped` override, or supervisor station sign-off—verify `pin_hash` against rate-limited PIN endpoints.
3. **Two-Factor Authentication Readiness (`Users.two_factor_enabled`):**
   - `two_factor_enabled` (`Boolean @default(false)`) is already present in `Users`. Milestone 1 enforces standard password + PIN flows while keeping the login state machine extensible for a `2FA_CHALLENGE_REQUIRED` step (`[FUTURE / OPTIONAL]`).
4. **Credential Hashing (`[PENDING APPROVAL]`):**
   - Both `password_hash` and `pin_hash` use salted cryptographic key derivation (`node:crypto` `scrypt` with random 16-byte salt + `timingSafeEqual`, or `argon2id`). Plaintext passwords and PINs are never logged or stored.

---

## 8. JWT Lifecycle and Token Transport (`[PROPOSED]` / `[PENDING APPROVAL]`)

Because SiamHub WMS must support **both** browser users (`SP2-WMS-Frontend`) and native/hybrid **Android PDA devices** (plus authenticated Socket.IO connections), token transport must work reliably across non-browser HTTP clients:

```mermaid
sequenceDiagram
    participant Client as Web SPA / Android PDA
    participant API as Express 5 Auth & API
    participant DB as PostgreSQL (Users & RBAC)

    Client->>API: POST /api/v1/auth/login { email, password }
    API->>DB: Fetch User + User_Roles + Permissions (check status == ACTIVE)
    DB-->>API: User record & effective role/permission set
    API->>DB: Insert audit_logs (action_type = LOGIN)
    API-->>Client: 200 OK { accessToken, expiresIn, user }

    Note over Client,API: Subsequent API Requests (Web & Android PDA)
    Client->>API: GET /api/v1/pick-tasks (Authorization: Bearer {accessToken})
    API->>API: Verify JWT signature, exp & claims
    API->>DB: Verify Users.status == ACTIVE & execute scoped query
    DB-->>API: Result rows
    API-->>Client: 200 OK { status: "success", data: [...] }

    Note over Client,API: Android PDA Quick Floor Confirmation
    Client->>API: POST /api/v1/auth/pin/verify { pin } + Bearer {accessToken}
    API->>DB: Verify Users.pin_hash & status == ACTIVE
    API-->>Client: 200 OK { verified: true, verifiedAt }
```

### Token & Session Design (`[PROPOSED]` / `[PENDING APPROVAL]`)

1. **Schema Reality — No Session Table in the 31-Table Baseline (`[EXISTING]`):**
   - The verified 31-table WMS schema contains **no `refresh_tokens` or `user_sessions` table**.
2. **Baseline Stateless JWT Option (`[PROPOSED]` — Zero Schema Changes Required):**
   - **Transport:** `Authorization: Bearer <access_token>` HTTP header for REST endpoints and `auth: { token }` during the Socket.IO connection handshake (`io.use()`). This works uniformly across React/Vite (`SP2-WMS-Frontend`), Android PDA clients, and automated API tests without cross-origin mobile cookie issues.
   - **Claims (Minimal Payload):** `sub` (`user_id`), `roles` (`string[]`), `ownerId` (`number | null` for `PRODUCT_OWNER`), `iat`, and `exp`.
   - **Active-Account Enforcement:** Protected requests validate both the cryptographic JWT signature/expiry and `Users.status === "ACTIVE"` in PostgreSQL—meaning suspending or deactivating an account (`status = "SUSPENDED"` / `"INACTIVE"`) blocks further API and Socket.IO access immediately without needing a token-revocation table.
   - **Stateless Logout Limitation:** Under stateless JWTs, `POST /api/v1/auth/logout` records a `LOGOUT` event in `audit_logs` and instructs the Web SPA or Android PDA to purge its stored token, **but does not cryptographically invalidate an already-issued unexpired JWT on the server before its `exp` timestamp** unless the user's `Users.status` is changed or a stateful revocation store is added.
3. **Stateful Refresh / Token Revocation Store (`[PENDING APPROVAL]`):**
   - If server-side per-device session revocation or rotating refresh tokens (e.g., short-lived `15m` access tokens paired with revocable shift-length refresh tokens, or `HttpOnly` refresh cookies for Web) are required, that implementation requires explicit approval to introduce either an additive `user_sessions` / `refresh_tokens` table or an external Redis session store.

---

## 9. Role-Based Access Control (RBAC)

### 9.1 Database Foundation (`[EXISTING]`)

RBAC is backed by four Stage 1 tables already live in PostgreSQL:
- `Roles` (`role_id`, `role_name` unique, `description`)
- `Permissions` (`permission_id`, `permission_name` unique, `description`)
- `User_Roles` (composite PK `[user_id, role_id]`)
- `Role_Permissions` (composite PK `[role_id, permission_id]`)

Because `User_Roles` is many-to-many, a user can hold multiple roles if needed, and authorization checks evaluate **granular permissions** (`<domain>:<action>`) rather than brittle hardcoded role-name `if/else` checks inside controllers.

### 9.2 Proposed Standard Roles & Permission Matrix (`[PROPOSED]`)

| Capability / Permission Code | `ADMIN` | `WAREHOUSE_MANAGER` | `WAREHOUSE_STAFF` | `PRODUCT_OWNER` |
| :--- | :---: | :---: | :---: | :---: |
| `users:manage`, `roles:manage` | Yes | — | — | — |
| `warehouses:manage` *(Warehouses, Zones, Locations)* | Yes | Yes | Read-only | — |
| `owners:manage` *(All Product Owners & Stores)* | Yes | Yes | Read-only | Own profile & stores only |
| `products:create`, `products:update` | Yes | Yes | — | **Own products only** |
| `products:approve` *(`approval_requests`)* | Yes | Yes | — | — |
| `receiving:execute`, `putaway:execute` | Yes | Yes | Yes *(Web & PDA)* | Read own GRNs |
| `inventory:read` | All | All | All | **Own stock balances only** |
| `inventory:adjust` *(Cycle count / write-off)* | Yes | Yes | Request via `approval_requests` | — |
| `orders:create`, `orders:import` | Yes | Yes | — | **Own orders only** |
| `orders:allocate` | Yes | Yes | Yes | — |
| `picking:execute` *(PDA pick & scan)* | Yes | Yes | Yes *(PDA)* | — |
| `picking:approve_skip` *(Location scan skip review)* | Yes | Yes | — | — |
| `packing:execute`, `parcels:manage` | Yes | Yes | Yes | Read own order parcels |
| `handover:execute` *(Courier manifest & sign-off)* | Yes | Yes | Yes | — |
| `audit_logs:read` | Yes | Yes | — | — |

---

## 10. Product Owner Account Scoping and Tenant Isolation

### 10.1 Strict Multi-Tenant Data Isolation Rule

Product Owners are external business clients storing merchandise inside SiamHub's warehouse. **A `PRODUCT_OWNER` user must never read, list, mutate, or infer the existence of another Product Owner's products, barcodes, online stores, goods receipts, inventory balances, or orders.**

### 10.2 Required Schema Bridge Decision (`[PENDING APPROVAL]`)

During the Stage 2 & Stage 5 ERD audits, we verified that the original 31-table ERD contains **no foreign key between `Users` and `Product_Owners`**:
- `Users` holds authentication identities (`user_id`, `email`, `password_hash`, ...).
- `Product_Owners` holds tenant business entities (`owner_id`, `owner_name`, `address`, `created_at`), which own `Online_Stores`, `Products`, `Goods_Receipts`, and `orders`.

Before implementing Product Owner API endpoints, one of the following two additive designs must be approved (**no schema change has been made yet**):

| Option | Schema Addition | Pros & Cons | Status |
| :--- | :--- | :--- | :--- |
| **Option A (Recommended)** | Add nullable `owner_id INTEGER` FK on `"Users"` referencing `"Product_Owners"("owner_id") ON DELETE RESTRICT` | Simple, fast `1:N` mapping: multiple logins from the same merchant company share `owner_id`; internal staff/admin users have `owner_id = NULL`. | **`[PENDING APPROVAL]`** |
| **Option B** | Create a `"User_Product_Owners"` join table (`user_id`, `owner_id`) | Needed only if a single external user login must switch between multiple distinct `Product_Owners` companies. | **`[PENDING APPROVAL]`** |

### 10.3 Defense-in-Depth Enforcement (`[PROPOSED]`)

1. **Never Trust Client `ownerId` Input:** When a caller has the `PRODUCT_OWNER` role, `ownerId` in request bodies or query strings is ignored/overridden by the server-verified `req.user.ownerId` resolved from authentication.
2. **Service-Layer Mandatory Scoping:** All repository/Prisma queries for tenant-owned tables (`Online_Stores`, `Products`, `Goods_Receipts`, `orders`, and joined `Inventory_Balances` / `parcels`) accept a typed `ActorContext`:
   - If `actor.isInternalStaff === true`: unrestricted (or optional `?ownerId=` filter).
   - If `actor.role === 'PRODUCT_OWNER'`: injects mandatory `WHERE ownerId = actor.ownerId` (or `product: { ownerId: actor.ownerId }` on `Inventory_Balances`).
3. **Anti-Enumeration (`IDOR` Protection):** Fetching `/api/v1/products/:id` or `/api/v1/orders/:id` queries `findFirst({ where: { id, ownerId: actor.ownerId } })` and returns `404 RESOURCE_NOT_FOUND` if owned by another tenant.

---

## 11. Middleware Architecture

### 11.1 Request Processing Pipeline (`[EXISTING]` + `[PROPOSED]`)

```mermaid
flowchart LR
    REQ["Incoming HTTP Request (Web or Android PDA)"] --> M1["1. helmet() [EXISTING]"]
    M1 --> M2["2. cors() [EXISTING]"]
    M2 --> M3["3. requestContext [PROPOSED]"]
    M3 --> M4["4. express.json() [EXISTING]"]
    M4 --> M5["5. rateLimiter [PROPOSED]"]
    M5 --> M6["6. requireAuth [PROPOSED]"]
    M6 --> M7["7. requirePermission [PROPOSED]"]
    M7 --> M8["8. resolveTenantScope [PROPOSED]"]
    M8 --> M9["9. validate(zodSchema) [PROPOSED]"]
    M9 --> CTRL["10. Controller & Service ($transaction + Audit)"]
    CTRL --> ERR["11. errorMiddleware [PROPOSED]"]
```

*(Note: As shown in Section 1.2, Socket.IO upgrade handshakes attach directly to Node's `httpServer` in [src/server.ts](../../src/server.ts) rather than passing through Express routes, so WebSocket connections run dedicated `io.use(socketAuthMiddleware)` handshake authentication verifying the same JWT and `Users.status === "ACTIVE"` rule.)*

### 11.2 Middleware Responsibility Table

| Order | Middleware | Status | Responsibility |
| :---: | :--- | :---: | :--- |
| 1 | `helmet()` | **`[EXISTING]`** | Sets HTTP security headers (`X-Content-Type-Options`, `Strict-Transport-Security`, CSP). |
| 2 | `cors()` | **`[EXISTING]`** *(extend allowlist `[PROPOSED]`)* | Currently restricts browser origins to single `FRONTEND_URL`; see Section 17.1 for native Android PDA vs. hybrid WebView `CORS_ORIGINS` allowlist rules. |
| 3 | `requestContext` | **`[PROPOSED]`** | Generates `X-Request-Id` (`crypto.randomUUID()`) for correlating logs, responses, and error reports. |
| 4 | `express.json({ limit: "1mb" })` | **`[EXISTING]`** *(add explicit limit)* | Parses JSON payloads safely and prevents memory exhaustion from oversized payloads. |
| 5 | `rateLimiter` | **`[PROPOSED]`** | Applies strict per-IP/per-account limits on `/api/v1/auth/login` and `/api/v1/auth/pin/verify`. |
| 6 | `requireAuth` | **`[PROPOSED]`** | Validates `Bearer` JWT, verifies account `status === "ACTIVE"`, attaches `req.user`. |
| 7 | `requirePermission(...)` | **`[PROPOSED]`** | Verifies `req.user.permissions` contains the required permission(s) for the endpoint. |
| 8 | `resolveTenantScope` | **`[PROPOSED]`** | Enforces `req.tenantScope = { ownerId }` for `PRODUCT_OWNER` users; rejects if unlinked. |
| 9 | `validate(schema)` | **`[PROPOSED]`** | Runs Zod `.safeParse()` against `{ body, query, params }` and strips unknown properties. |
| 10 | `errorMiddleware` | **`[PROPOSED]`** | Express 5 4-argument error handler catching rejected `async` promises, `AppError`, `ZodError`, and Prisma client errors (`P2002`, `P2003`, `P2025`). |

---

## 12. Prisma and Database Access Patterns

### 12.1 Connection & Client Singleton (`[EXISTING]`)

[src/lib/prisma.ts](../../src/lib/prisma.ts) initializes a single `PrismaClient` instance backed by `@prisma/adapter-pg` (`PrismaPg`). All services import this shared `prisma` singleton rather than instantiating new pools.

### 12.2 Critical Data-Integrity Patterns for the 31-Table Schema (`[PROPOSED]`)

1. **Interactive Transactions (`prisma.$transaction`) for Multi-Table Workflows:**
   Every warehouse state change that touches balances, tasks, movements, and audit logs **must** execute inside a single `prisma.$transaction(async (tx) => { ... })`. For example, completing a `PutawayTask` atomically:
   - Updates `Putaway_Tasks` (`status = 'COMPLETED'`, `completed_at = now()`).
   - Increments `Inventory_Balances.quantity_on_hand` at the target bin.
   - Inserts an immutable `Stock_Movements` ledger entry (`movement_type = 'PUTAWAY'`).
   - Inserts an `audit_logs` entry.
2. **Preventing Negative Stock & Race Conditions on `Inventory_Balances`:**
   - Never use read-modify-write in application memory (`const bal = await find(); await update(bal.qty - x)`).
   - During allocation (`stock_allocations`) and picking, acquire row-level locks (`SELECT ... FROM "Inventory_Balances" WHERE "balance_id" = $1 FOR UPDATE`) or perform atomic conditional updates (`updateMany` checking `quantity_on_hand - quantity_allocated >= requestedQty`) inside the transaction, throwing `409 CONCURRENT_STOCK_CONFLICT` if affected count is `0`.
3. **Handling Nullable `lot_id` on `Inventory_Balances`:**
   - In PostgreSQL, standard B-tree `UNIQUE (product_id, location_id, lot_id)` allows multiple rows where `lot_id IS NULL`.
   - For non-lot products (`Products.tracks_lot === false`), the inventory service helper must serialize balance creation/upserts within a transaction (locking parent `(product_id, location_id)` or checking `findFirst({ where: { productId, locationId, lotId: null } })`) so duplicate `NULL`-lot balance rows are never created.
4. **Precision Decimal Handling (`DECIMAL(10,2)`):**
   - `Products.weight`, `packing_sessions.actual_weight`, `parcels.expected_weight`, and `parcels.actual_weight` use PostgreSQL `DECIMAL(10,2)`. Services must compute expected parcel weight using Prisma `Decimal` arithmetic (not IEEE-754 floating-point `Number`) to avoid rounding drift (`0.1 + 0.2 !== 0.30`).
5. **Physical Casing Safety in Raw Queries:**
   - Standard Prisma Client calls (`tx.user`, `tx.product`, `tx.warehouse`, `tx.order`) automatically map to the exact ERD table names (`"Users"`, `"Products"`, `"WAREHOUSES"`, `"orders"`). Whenever `tx.$queryRaw` is used (e.g., `SELECT ... FOR UPDATE`), table and column identifiers must use exact double-quoted physical names.

---

## 13. Service-Layer and Business Logic Organization (`[PROPOSED]`)

### 13.1 Layered Dependency Rule

- **Controllers** depend on **Services** (never directly on `prisma` or other controllers).
- **Services** encapsulate all WMS domain invariants and may compose focused cross-module helpers (e.g., `InventoryLedgerService` and `AuditService`) by passing the active Prisma transaction client (`tx: Prisma.TransactionClient`).

### 13.2 Core Warehouse State-Machine Flows Supported by the 31 Tables

1. **Catalog & Approval Flow:** Product Owner creates `Products` + `Product_Barcodes` → creates `approval_requests` (`request_type = 'PRODUCT_APPROVAL'`, `status = 'PENDING'`) → Warehouse Manager reviews & approves before inbound receiving is permitted.
2. **Inbound & Putaway Flow:** Staff creates `Goods_Receipts` + `Goods_Receipt_Items` (requiring `Inventory_Lots` whenever `Products.tracks_lot` or `tracks_expiry` is `true`) → generates `Putaway_Tasks` → PDA scan of destination `STORAGE_LOCATIONS.location_code` updates `Inventory_Balances` and writes `Stock_Movements`.
3. **Order Allocation & Picking Flow:** Orders arrive via `import_batches` or manual entry (`orders` + `order_items`) → allocation service reserves stock in `stock_allocations` (FEFO by `Inventory_Lots.expiry_date` when `tracks_expiry = true`, otherwise FIFO) → generates `pick_tasks` + `pick_task_items` → PDA picker scans `location_code` and `barcode_value` (if a picker sets `location_scan_skipped = true`, a reason/approval is logged in `approval_requests` / `audit_logs`).
4. **Packing, Weight Check & AI / Real-Time Hooks:** Packing station opens `packing_sessions`, scans items into `packing_items`, seals one or more `parcels` comparing calculated `expected_weight` against scale `actual_weight`, emits live status updates via Socket.IO (`[EXISTING]` gateway extended with authenticated rooms), and keeps optional non-blocking hooks open for the FastAPI AI service (`[EXISTING]` `/analyze` stub for future anomaly/packing intelligence).
5. **Dispatch Handover Flow:** Staff creates `handover_documents` for a courier/vehicle, scans sealed `parcels.tracking_number` into `handover_parcels` (`@@unique([handoverId, parcelId])` prevents double-scans), and finalizes courier sign-off.

---

## 14. Audit Logging (`[PROPOSED]`)

Audit logging uses the Stage 1 `audit_logs` table (`log_id`, `user_id`, `action_type`, `table_name`, `record_id`, `old_values`, `new_values`, `created_at`):

1. **Transactional Co-Commit Pattern:**
   `auditService.log(tx, { userId, actionType, tableName, recordId, oldValues, newValues })` runs inside the **same `prisma.$transaction`** as the business write. If the business write rolls back, no phantom audit log is written; if the audit insert fails, the business mutation rolls back—guaranteeing 100% audit completeness.
2. **Mandatory Audited Operations:**
   - User creation, role/permission changes, status suspension, PIN changes.
   - Product approval/rejection decisions (`approval_requests`).
   - Warehouse/zone/location structural edits.
   - Goods receipt confirmation, manual inventory adjustments, and stock transfers.
   - Order cancellation, pick-location scan skips (`location_scan_skipped = true`), parcel weight overrides, and courier handover completion.
3. **Sensitive Field Redaction:**
   Before serializing `old_values` and `new_values` to JSON, the audit helper automatically strips `passwordHash`, `password_hash`, `pinHash`, `pin_hash`, and token fields so credentials never enter `audit_logs`.

---

## 15. BigSeller Integration Architecture (`[FUTURE / OPTIONAL]`)

In accordance with Senior Project 2 constraints, **BigSeller API access and live external order retrieval are never assumed**:

1. **Core WMS Independence:** Every catalog, receiving, inventory, order, picking, packing, and handover workflow operates 100% independently through SiamHub WMS's own Web Portal, Android PDA endpoints, and standard CSV/XLSX batch uploads (`import_batches`).
2. **Existing Schema Readiness:**
   - `Online_Stores` (`platform = 'BigSeller'`, `'Shopee'`, `'Lazada'`, `'TikTok Shop'`) already models merchant storefronts per `Product_Owners`.
   - `Products` (`@@unique([ownerId, sku])`) and `Product_Barcodes` (`barcode_value`) store merchant SKUs and GTINs whether entered manually or imported from a BigSeller export spreadsheet.
   - `import_batches` + `orders` (`@@unique([ownerId, orderNumber])`) natively track spreadsheet/file order imports (`file_name`, `imported_by`, `import_status`).
3. **Ports & Adapters Isolation:**
   If BigSeller file templates or API credentials become available later, integration code lives exclusively inside `src/modules/integrations/bigseller/` as an **Adapter** that maps external payloads into standard internal `ProductsService` and `OrdersService` DTOs—requiring zero changes to core warehouse tables or picking/packing logic.

---

## 16. API Testing Strategy (`[PROPOSED]`)

Currently, `package.json` has `"test": "echo \"Error: no test specified\" && exit 1"` (`[EXISTING]`). The proposed 3-tier testing strategy ensures reliability without risking development data:

| Test Tier | Scope | Database Strategy | Key Scenarios Verified |
| :--- | :--- | :--- | :--- |
| **1. Unit Tests** | Pure domain calculators, Zod schemas, FEFO/FIFO sorting, parcel weight tolerance math, RBAC permission evaluators | No database (in-memory, sub-second) | Weight discrepancy math (`Decimal`), SKU/barcode normalization, invalid state-transition rejection |
| **2. Integration Tests** | Express routes + middleware + Services + PostgreSQL (`supertest` / `fetch`) | Dedicated test database (`siamhub_wms_test`) or rolled-back transactions — **never touches dev data** | Auth & PIN verification, RBAC `403` enforcement, **Product Owner cross-tenant isolation (`404`/`403`)**, duplicate `(ownerId, sku)` `409` handling, concurrent stock allocation locking |
| **3. End-to-End Workflow Tests** | Full fulfillment lifecycle across all 5 database stages | Isolated test DB seeded via `prisma migrate deploy` + `seed.ts` | Owner creates product → Manager approves → Staff receives GRN & completes putaway → Order imported & allocated → PDA picks → Station packs parcel → Courier handover signed off |

---

## 17. Security Considerations

| Security Control | Status | Implementation Detail |
| :--- | :---: | :--- |
| **HTTP Security Headers (`helmet`)** | **`[EXISTING]`** | Enabled globally in `src/app.ts`. |
| **CORS Origin Restriction (`cors`)** | **`[EXISTING]` + `[PROPOSED]`** | Currently locked to single `process.env.FRONTEND_URL` (`http://localhost:5173`) in `src/app.ts` and `src/server.ts`; proposed `CORS_ORIGINS` allowlist supports hybrid WebView PDA clients (see Section 17.1). |
| **Parameterized SQL (Prisma 7)** | **`[EXISTING]`** | All queries use Prisma Client or tagged template `$queryRaw\`...\`` parameterization, preventing SQL injection. |
| **Environment Secret Isolation** | **`[EXISTING]` + `[PROPOSED]`** | `.env` excluded via `.gitignore`; `src/config/env.ts` validates required secrets at boot and never logs connection strings or JWT keys. |
| **Strict Payload Validation (`zod`)** | **`[PROPOSED]`** | Unknown body fields stripped; integer IDs, positive quantities, and string lengths validated before hitting services. |
| **Password & Floor PIN Protection** | **`[PROPOSED]`** | Salted `scrypt`/`argon2id` hashes; separate rate-limiter on `/auth/login` and `/auth/pin/verify`; PIN verification requires an already-authenticated user context on the device. |
| **Multi-Tenant IDOR Prevention** | **`[PROPOSED]`** | Mandatory `ownerId` scoping derived from `req.user` (never client body/query) on all `PRODUCT_OWNER` operations. |
| **Destructive-Delete Prevention** | **`[EXISTING]` + `[PROPOSED]`** | Database enforces `ON DELETE RESTRICT` across `Users`, `Product_Owners`, `Products`, `STORAGE_LOCATIONS`, `Inventory_Balances`, `orders`, and `audit_logs`; API deactivates accounts/records via `status` instead of `DELETE`. |
| **Error Sanitization** | **`[EXISTING]` + `[PROPOSED]`** | Follows existing `/api/db-health` pattern: log internal error details server-side, return safe structured error codes to clients. |

### 17.1 Android PDA CORS Behavior: Native HTTP vs. Hybrid WebView (`[EXISTING]` vs. `[PROPOSED]`)

Currently, both [src/app.ts](../../src/app.ts) and [src/server.ts](../../src/server.ts) configure CORS with a single origin string (`origin: process.env.FRONTEND_URL || "http://localhost:5173"`). How Android PDA devices interact with CORS depends on the PDA client technology:

1. **Native Android HTTP Clients (Kotlin `OkHttp` / `Retrofit`, Flutter `dio`, React Native `fetch`):**
   - Native mobile HTTP stacks do **not** send a browser `Origin` header by default, so standard server-side `cors()` does not block them even under the current single-string `FRONTEND_URL` configuration.
2. **Hybrid WebView Android PDA Apps (Capacitor, Ionic, Cordova, Android System WebView):**
   - Hybrid WebView runtimes execute inside a Chromium WebView context and attach explicit origin headers such as `Origin: capacitor://localhost`, `Origin: ionic://localhost`, or `Origin: http://localhost`.
   - Under the existing single-string `FRONTEND_URL` setting, those WebView preflight (`OPTIONS`) and Socket.IO handshake requests would be **rejected by CORS**.
3. **Proposed `CORS_ORIGINS` Allowlist Configuration (`[PROPOSED]`):**
   - In Milestone 1 (`src/config/env.ts`), replace or extend single-origin matching with a parsed comma-separated allowlist (`CORS_ORIGINS=http://localhost:5173,capacitor://localhost,http://localhost`) shared by both Express `cors()` and Socket.IO `new Server(httpServer, { cors })`:
     - Requests with no `Origin` header (native Android PDA HTTP clients, server-to-server health probes) are permitted.
     - Browser and WebView requests are permitted **only** when their exact `Origin` appears in the validated `CORS_ORIGINS` allowlist (never wildcard `*` when `credentials: true`).

---

## 18. Backend Implementation Sequence (`[PROPOSED]`)

*(Note: No prior `docs/architecture/backend-development-roadmap.md` existed in the repository; the milestone sequence below serves as the canonical backend API implementation roadmap built on top of the completed 31-table schema.)*

```mermaid
flowchart TD
    DB["Completed Foundation [EXISTING] - PostgreSQL 17 (31 Tables, 6 Migrations), Express 5, Socket.IO, FastAPI Health"]
    M1["Milestone 1 - Core Foundation, Auth, PIN, RBAC & Seed (Users, Roles, Permissions, User_Roles, Role_Permissions, audit_logs)"]
    M2["Milestone 2 - Tenants, Catalog, Approvals & Warehouse Topology (Product_Owners, Online_Stores, Products, Product_Barcodes, approval_requests, WAREHOUSES, WAREHOUSE_ZONES, STORAGE_LOCATIONS)"]
    M3["Milestone 3 - Inbound Receiving, Putaway & Inventory Ledger (Goods_Receipts, Goods_Receipt_Items, Inventory_Lots, Putaway_Tasks, Inventory_Balances, Stock_Movements)"]
    M4["Milestone 4 - Order Management, FEFO/FIFO Allocation & PDA Picking (import_batches, orders, order_items, stock_allocations, pick_tasks, pick_task_items)"]
    M5["Milestone 5 - Packing Station, Parcel Weight Check, Handover & Real-Time Events (packing_sessions, packing_items, parcels, handover_documents, handover_parcels + Socket.IO)"]
    M6["Milestone 6 - Hardening, Integration Tests & Optional Import Adapters (Concurrency Tests, Audit Review, Optional CSV / BigSeller Translators)"]

    DB --> M1 --> M2 --> M3 --> M4 --> M5 --> M6
```

| Milestone | Key Deliverables | Exit Criteria |
| :--- | :--- | :--- |
| **Milestone 1: Auth, RBAC & Foundation** | Env config, global error & Zod middleware, `audit.service.ts`, `prisma/seed.ts` (4 roles + permissions + bootstrap Admin), `/api/v1/auth` (login, `me`, PIN setup/verify), `/api/v1/users`, `/api/v1/roles`, plus approved `Users ↔ Product_Owners` link | Admin, Staff, and Product Owner logins work; RBAC guards enforce permissions; floor PIN works; `audit_logs` recorded transactionally |
| **Milestone 2: Master Data & Approvals** | Product Owner & Online Store APIs, Product & Barcode CRUD + CSV import, `approval_requests` workflow, Warehouse → Zone → Storage Location CRUD + PDA barcode/location lookup endpoints | Product Owner isolation verified (`403`/`404` cross-tenant tests); Manager can approve submitted products; scannable bins created |
| **Milestone 3: Inbound & Inventory** | GRN creation & receiving confirmation, lot/expiry validation (`tracks_lot`, `tracks_expiry`), Putaway task generation & PDA completion, real-time `Inventory_Balances` & `Stock_Movements` ledger + manual adjustment approval | Completing putaway atomically updates `Inventory_Balances` and writes `Stock_Movements`; non-negative stock invariants verified |
| **Milestone 4: Orders, Allocation & Picking** | Manual & batch CSV order creation (`import_batches`), transactional FEFO/FIFO `stock_allocations`, `pick_tasks` queue & PDA item-scan workflow (including `location_scan_skipped` supervisor approval) | Concurrent allocations cannot oversell stock; PDA picking transitions order to `PICKED` cleanly |
| **Milestone 5: Packing, Parcels & Handover** | Packing session verification (`packing_items`), multi-parcel creation (`parcels`) with `Decimal` expected vs. actual weight check, courier `handover_documents` & parcel manifest scan (`handover_parcels`), Socket.IO live floor updates | End-to-end order lifecycle (`PENDING` → `ALLOCATED` → `PICKED` → `PACKED` → `HANDED_OVER`) verified |
| **Milestone 6: Hardening & Optional Adapters** | Full automated integration/E2E test suite, rate-limit tuning, API documentation (OpenAPI/Swagger), and optional BigSeller spreadsheet adapter | All automated tests, build (`npm run build`), and security checks pass for Senior Project 2 defense |

---

## Appendix: Summary of Open Decisions (`[PENDING APPROVAL]`)

Before writing code for **Milestone 1**, please confirm these four lightweight technical choices:

1. **`Users` ↔ `Product_Owners` Schema Link:** Approve **Option A** (additive nullable `owner_id` FK on `"Users"` referencing `"Product_Owners"("owner_id")`) vs. **Option B** (`"User_Product_Owners"` join table).
2. **Session & Token Strategy for Web + Android PDA:** Confirm **Stateless Bearer JWT** validated against `Users.status === 'ACTIVE'` (requires zero new database tables; client logout clears stored token without server-side pre-expiry revocation), OR approve adding a stateful `user_sessions` / `refresh_tokens` store for per-device refresh/revocation.
3. **Crypto & JWT Libraries:** Use Node 26 built-in `node:crypto` (`scrypt`) + `jose` (minimal footprint, pure ESM), or `bcryptjs` + `jsonwebtoken`?
4. **Automated Test Runner:** Use `vitest` + `supertest`, or Node 26's built-in `node:test` runner?
