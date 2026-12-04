# Authentication API contract

All paths start with `/api`. JSON errors use `{ "error": { "code": "...", "message": "..." } }`. Typical statuses: 401 missing/expired/invalid credentials, 403 denied permission/channel/origin, 404 missing/scoped resource, 409 conflict/last administrator, 422 validation, 429 rate limit. Never log Authorization headers, cookies, passwords or reset tokens.

Web authentication POSTs require `Origin` matching AUTH_ALLOWED_ORIGINS and `X-SiamHub-Client: web`, with browser credentials enabled. Native Android sends `X-SiamHub-Client: android` without an Origin. Authenticated calls supply `Authorization: Bearer <access credential>`. Android refresh credentials must be stored in platform-backed secure storage, never plain preferences or logs. They are returned in JSON for Android only; web refresh is an HttpOnly cookie.

| Method/path | JSON input / result |
|---|---|
| POST /auth/login | `{email,password,remember:false}` → accessToken, accessExpiresAt, sessionExpiresAt, user; Android also refreshToken |
| POST /auth/refresh | Web cookie and empty body; Android `{refreshToken}` → rotated login response |
| GET /auth/me | Bearer → `{user}` |
| POST /auth/logout | Web cookie; Android `{refreshToken}`; optional bearer → `{ok:true}` |
| POST /auth/logout-all | Bearer → revoke every session, `{ok:true}` |
| POST /auth/change-password | Bearer and `{currentPassword,newPassword}` → revoke sessions, `{ok:true}` |
| POST /auth/forgot-password | `{email}` → generic message, including absent/unavailable accounts |
| POST /auth/reset-password | `{token,password}` → single-use completion, `{ok:true}` |

Safe profiles also expose `hasPassword`, a boolean used for Set Password versus Reset Password labels; no password or hash is exposed.

Example safe profile: `{ "id": 12, "fullName": "Warehouse supervisor", "email": "supervisor@example.invalid", "status": "ACTIVE", "roles": ["SUPERVISOR"], "permissions": ["inventory.read"], "ownerIds": [], "createdAt": "2026-12-02T00:00:00.000Z" }`. Example permissions are abbreviated, not an instruction to seed that exact grant set. Refresh never extends the absolute session lifetime. Reusing any spent refresh credential revokes its family; clients must serialize refresh and replace both returned credentials atomically.

## Administration

| Method/path | Input / permission |
|---|---|
| GET /users | page, pageSize (max100), search (ID, USR-prefixed ID, name or email), status query; users.read → `{total,page,rows}` |
| POST /users | `{fullName,email,roleIds:[1],ownerId:null}`; users.create + users.assign_roles; 201 safe enrolled-pending profile |
| GET /users/:id | users.read → safe profile |
| PATCH /users/:id | `{fullName,email,roleIds?,ownerId?,status?}`; users.update; optional roles/owner also require users.assign_roles, status requires users.deactivate; one atomic transaction |
| PATCH /users/:id/status | `{status:"ACTIVE"}`, INACTIVE, or ENROLLMENT_REQUIRED (only without a password); users.deactivate |
| PUT /users/:id/roles | `{roleIds:[1,2]}`; users.assign_roles |
| GET /users/:id/owners | users.read → `{ownerIds:[]}` |
| PUT /users/:id/owners | `{ownerIds:[5]}` (maximum one); users.update + users.assign_roles |
| POST /users/:id/reset-password | users.update; `{delivery,message}` with accepted, not_configured, failed or ineligible; never a credential |
| GET /roles or /roles/:id | roles.read → role id/name/description/permissions |
| POST /roles | `{name:"CUSTOM_ROLE",description:"..."}`; roles.manage; no default grants |
| PATCH /roles/:id | same input; roles.manage |
| PUT /roles/:id/permissions | `{permissions:["inventory.read"]}`; roles.manage + permissions.manage |
| GET /permissions | permissions.read → catalog |
| GET /owners | owners.read → up to100 active owner options, seller-scoped |
| GET /security-audit | audit.read; page/pageSize → `{rows}` of safe audit metadata |

Mutation results are normally `{ok:true}`, except creation/role metadata/owner mappings. Unknown properties are rejected by strict input schemas. Owner options currently cap at100; full owner management and paginated selection are not implemented. Permission definitions are a server-managed catalog, not arbitrary client-created capabilities. The audit endpoint lists security events; search/status query fields do not filter audit records.

Successful authentication and reset responses are `Cache-Control: no-store`. Health/readiness endpoints retain their existing public diagnostics and expose no credentials. Warehouse controllers remain 404 pending integration; this contract does not imply inventory or receiving REST APIs exist.

Soft deletion uses the existing status endpoint with INACTIVE. It preserves the user row and business relationships, revokes sessions and outstanding reset links, and rejects self-deactivation and removal of the last active administrator. Restore an account with a password as ACTIVE, or an unenrolled account as ENROLLMENT_REQUIRED.
