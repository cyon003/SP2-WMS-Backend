# Permission matrix

Default grants for newly created canonical roles. Existing roles are not overwritten by seeding. Grants enable capabilities; resource ownership, task assignment, channel policy and existing Stage 3 business rules still apply. A catalog entry does not imply that its HTTP controller is implemented.

| Permission | ADMIN | SUPERVISOR | OFFICE_STAFF | WAREHOUSE_STAFF | SELLER |
|---|---|---|---|---|---|
| users.read | Yes | — | — | — | — |
| users.create | Yes | — | — | — | — |
| users.update | Yes | — | — | — | — |
| users.deactivate | Yes | — | — | — | — |
| users.assign_roles | Yes | — | — | — | — |
| roles.read | Yes | — | — | — | — |
| roles.manage | Yes | — | — | — | — |
| permissions.read | Yes | — | — | — | — |
| permissions.manage | Yes | — | — | — | — |
| products.read | Yes | Yes | Yes | — | Yes |
| products.create | Yes | — | Yes | — | — |
| products.update | Yes | — | Yes | — | — |
| products.manage_barcodes | Yes | — | Yes | — | — |
| owners.read | Yes | Yes | Yes | — | Yes |
| owners.manage | Yes | — | — | — | — |
| stores.read | Yes | Yes | Yes | — | Yes |
| stores.manage | Yes | — | — | — | — |
| warehouses.read | Yes | Yes | Yes | — | — |
| warehouses.manage | Yes | — | — | — | — |
| zones.manage | Yes | — | — | — | — |
| locations.manage | Yes | — | — | — | — |
| receiving.read | Yes | Yes | Yes | Yes | Yes |
| receiving.create | Yes | — | Yes | — | — |
| receiving.update | Yes | — | Yes | — | — |
| receiving.assign | Yes | Yes | — | — | — |
| receiving.inspect | Yes | — | — | Yes | — |
| receiving.complete | Yes | Yes | — | Yes | — |
| receiving.approve | Yes | Yes | — | — | — |
| receiving.cancel | Yes | — | Yes | — | — |
| putaway.read | Yes | Yes | Yes | Yes | — |
| putaway.assign | Yes | Yes | — | — | — |
| putaway.complete | Yes | — | — | Yes | — |
| inventory.read | Yes | Yes | Yes | — | Yes |
| inventory.transfer | Yes | Yes | — | — | — |
| inventory.adjust | Yes | Yes | — | — | — |
| inventory.movements.read | Yes | Yes | Yes | — | Yes |
| inventory.damage.read | Yes | Yes | Yes | — | Yes |
| inventory.expiry.read | Yes | Yes | Yes | — | Yes |
| reports.read | Yes | Yes | Yes | — | Yes |
| reports.export | Yes | Yes | Yes | — | Yes |
| audit.read | Yes | — | — | — | — |
| settings.manage | Yes | — | — | — | — |

Admin APIs are implemented. Receiving/inventory authorization is implemented in the internal gateway, with HTTP integration pending. Office Staff creates and updates receiving records; the current Stage 3 contract reserves assignment for Supervisor/Admin. Warehouse completion requires the assigned task. Sellers are read-only within their active owner. Future assignment-policy changes must update both domain rules and grants together.
