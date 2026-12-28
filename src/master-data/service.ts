import type { Prisma } from "../generated/prisma/client.js";
import { AuthService, allowed, securityLock } from "../auth/service.js";
import type { Identity, Tx } from "../auth/service.js";
import { requireThat } from "../stage3/validation.js";
import {
  schemas,
  query,
  recordId,
  barcodeBody,
  unitQuery,
} from "./validation.js";
import type { Kind } from "./validation.js";
const config = {
  sellers: {
    model: "productOwner",
    table: "Product_Owners",
    read: "owners.read",
    write: "owners.manage",
    name: "ownerName",
    filters: [],
  },
  products: {
    model: "product",
    table: "Products",
    read: "products.read",
    write: "products.update",
    name: "productName",
    filters: ["ownerId", "unit", "barcode"],
  },
  warehouses: {
    model: "warehouse",
    table: "WAREHOUSES",
    read: "warehouses.read",
    write: "warehouses.manage",
    name: "warehouseName",
    filters: [],
  },
  zones: {
    model: "warehouseZone",
    table: "WAREHOUSE_ZONES",
    read: "warehouses.read",
    write: "zones.manage",
    name: "zoneName",
    filters: ["warehouseId"],
  },
  locations: {
    model: "storageLocation",
    table: "STORAGE_LOCATIONS",
    read: "warehouses.read",
    write: "locations.manage",
    name: "locationCode",
    filters: ["zoneId", "warehouseId"],
  },
} as const;
type Row = { id: number; [key: string]: unknown };
// Internal structural adapter: model names are fixed above and all fields are parsed by strict schemas.
interface Delegate {
  findFirst(args: object): Promise<Row | null>;
  findMany(args: object): Promise<Row[]>;
  count(args: object): Promise<number>;
  create(args: object): Promise<Row>;
  update(args: object): Promise<Row>;
}
const model = (tx: Tx, kind: Kind) =>
  tx[config[kind].model] as unknown as Delegate;
const json = (data: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(data));
export class MasterDataService {
  constructor(readonly auth: AuthService) {}
  private run<T>(
    token: string,
    permission: string,
    write: boolean,
    work: (tx: Tx, actor: Identity) => Promise<T>,
  ) {
    return this.auth.db.$transaction(
      async (tx) => {
        // Same lock order as authorized Stage 3: warehouse commands, then security.
        if (write)
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(31003, 1)::text`;
        await securityLock(tx);
        const actor = await this.auth.authenticate(token, tx);
        allowed(actor, permission);
        return work(tx, actor);
      },
      { timeout: 15000 },
    );
  }
  private scope(kind: Kind, actor: Identity): object {
    if (!actor.roles.includes("SELLER")) return {};
    requireThat(
      kind === "sellers" || kind === "products",
      "Permission denied",
      "FORBIDDEN",
      403,
    );
    return kind === "sellers"
      ? { id: { in: actor.ownerIds } }
      : { ownerId: { in: actor.ownerIds } };
  }
  private async get(tx: Tx, actor: Identity, kind: Kind, id: number) {
    const row = await model(tx, kind).findFirst({
      where: { AND: [{ id }, this.scope(kind, actor)] },
    });
    requireThat(row, "Record not found", "NOT_FOUND", 404);
    return row;
  }
  list(token: string, kind: Kind, raw: unknown) {
    const f = query.parse(raw),
      c = config[kind];
    requireThat(
      ["id", c.name, ...(kind === "products" ? ["sku", "unit"] : [])].includes(
        f.sortBy,
      ),
      "Unsupported sort field",
      "VALIDATION",
      422,
    );
    for (const key of [
      "ownerId",
      "warehouseId",
      "zoneId",
      "unit",
      "barcode",
    ] as const)
      requireThat(
        f[key] === undefined || (c.filters as readonly string[]).includes(key),
        "Unsupported filter",
        "VALIDATION",
        422,
      );
    return this.run(token, c.read, false, async (tx, actor) => {
      const where: Record<string, unknown> = { AND: [this.scope(kind, actor)] };
      if (f.active !== undefined) where.active = f.active === "true";
      if (f.search)
        where.OR = [
          { [c.name]: { contains: f.search, mode: "insensitive" } },
          ...(kind === "products"
            ? [{ sku: { contains: f.search, mode: "insensitive" } }]
            : []),
        ];
      if (f.ownerId) where.ownerId = f.ownerId;
      if (f.unit) where.unit = f.unit;
      if (f.barcode) where.barcodes = { some: { barcodeValue: f.barcode } };
      if (f.zoneId) where.zoneId = f.zoneId;
      if (f.warehouseId)
        Object.assign(
          where,
          kind === "locations"
            ? { zone: { warehouseId: f.warehouseId } }
            : { warehouseId: f.warehouseId },
        );
      return {
        rows: await model(tx, kind).findMany({
          where,
          orderBy: [
            { [f.sortBy]: f.sortOrder },
            ...(f.sortBy === "id" ? [] : [{ id: "asc" }]),
          ],
          skip: (f.page - 1) * f.pageSize,
          take: f.pageSize,
        }),
        total: await model(tx, kind).count({ where }),
        page: f.page,
        pageSize: f.pageSize,
      };
    });
  }
  detail(token: string, kind: Kind, id: unknown) {
    return this.run(token, config[kind].read, false, (tx, actor) =>
      this.get(tx, actor, kind, recordId.parse(id)),
    );
  }
  save(token: string, kind: Kind, raw: unknown, id?: unknown) {
    const data = (
      id === undefined ? schemas[kind] : schemas[kind].partial()
    ).parse(raw);
    requireThat(
      Object.keys(data).length > 0,
      "No changes supplied",
      "VALIDATION",
      422,
    );
    const key = id === undefined ? undefined : recordId.parse(id);
    return this.run(
      token,
      kind === "products" && key === undefined
        ? "products.create"
        : config[kind].write,
      true,
      async (tx, actor) => {
        // Seller master mutations are internal operations even if custom grants are accidentally expanded.
        requireThat(
          !actor.roles.includes("SELLER"),
          "Seller master data is read-only",
          "FORBIDDEN",
          403,
        );
        const before =
          key === undefined ? null : await this.get(tx, actor, kind, key);
        const next = { ...before, ...data };
        await this.validate(tx, kind, next, before, data);
        const row =
          key === undefined
            ? await model(tx, kind).create({ data })
            : await model(tx, kind).update({ where: { id: key }, data });
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            actionType: key === undefined ? "MASTER_CREATED" : "MASTER_UPDATED",
            tableName: config[kind].table,
            recordId: row.id,
            ...(before ? { oldValues: json(before) } : {}),
            newValues: json(row),
          },
        });
        return row;
      },
    );
  }
  private async validate(
    tx: Tx,
    kind: Kind,
    n: Record<string, unknown>,
    before: Row | null,
    patch: object,
  ) {
    const changed = (...keys: string[]) =>
      before &&
      keys.some((k) => k in patch && String(n[k]) !== String(before[k]));
    if (kind === "products") {
      requireThat(
        !!(await tx.productOwner.findFirst({
          where: { id: Number(n.ownerId), active: true },
        })),
        "Active seller required",
        "VALIDATION",
        422,
      );
      if (before) {
        requireThat(
          !changed("ownerId"),
          "Product seller cannot be changed",
          "CONFLICT",
          409,
        );
        if (changed("sku", "unit", "tracksLot", "tracksExpiry"))
          requireThat(
            !(await tx.product.count({
              where: {
                id: before.id,
                OR: [
                  { goodsReceiptItems: { some: {} } },
                  { inventoryLots: { some: {} } },
                  { inventoryBalances: { some: {} } },
                  { stockMovements: { some: {} } },
                  { orderItems: { some: {} } },
                ],
              },
            })),
            "Referenced product identity and tracking fields are immutable",
            "CONFLICT",
            409,
          );
        if (n.active === false)
          requireThat(
            !(await tx.product.count({
              where: {
                id: before.id,
                OR: [
                  {
                    inventoryBalances: {
                      some: {
                        OR: [
                          { quantityOnHand: { gt: 0 } },
                          { quantityAllocated: { gt: 0 } },
                        ],
                      },
                    },
                  },
                  {
                    goodsReceiptItems: {
                      some: {
                        goodsReceipt: {
                          status: { notIn: ["COMPLETED", "CANCELLED"] },
                        },
                      },
                    },
                  },
                  {
                    goodsReceiptItems: {
                      some: {
                        putawayTasks: {
                          some: {
                            status: { notIn: ["COMPLETED", "CANCELLED"] },
                          },
                        },
                      },
                    },
                  },
                  {
                    orderItems: {
                      some: {
                        order: {
                          status: {
                            notIn: ["COMPLETED", "CANCELLED", "SHIPPED"],
                          },
                        },
                      },
                    },
                  },
                ],
              },
            })),
            "Product has stock or unfinished work",
            "CONFLICT",
            409,
          );
      }
    }
    if (kind === "zones") {
      requireThat(
        !!(await tx.warehouse.findFirst({
          where: { id: Number(n.warehouseId), active: true },
        })),
        "Active warehouse required",
        "VALIDATION",
        422,
      );
      requireThat(
        !changed("warehouseId"),
        "Zone warehouse cannot be changed",
        "CONFLICT",
        409,
      );
    }
    if (kind === "locations") {
      requireThat(
        !!(await tx.warehouseZone.findFirst({
          where: {
            id: Number(n.zoneId),
            active: true,
            warehouse: { active: true },
          },
        })),
        "Active zone and warehouse required",
        "VALIDATION",
        422,
      );
      requireThat(
        !changed("zoneId"),
        "Location zone cannot be changed",
        "CONFLICT",
        409,
      );
      if (before) {
        const referenced = await tx.storageLocation.count({
          where: {
            id: before.id,
            OR: [
              { inventoryBalances: { some: {} } },
              { putawayTasks: { some: {} } },
              { incomingStockMovements: { some: {} } },
              { outgoingStockMovements: { some: {} } },
              { pickTaskItems: { some: {} } },
            ],
          },
        });
        if (
          changed("locationCode", "rowNo", "levelNo", "bayNo", "locationType")
        )
          requireThat(
            !referenced,
            "Referenced location identity is immutable",
            "CONFLICT",
            409,
          );
        if (n.active === false)
          requireThat(
            !referenced,
            "Referenced locations cannot be deactivated",
            "CONFLICT",
            409,
          );
        if (n.capacity !== null && n.capacity !== undefined) {
          const stock = await tx.inventoryBalance.aggregate({
            where: { locationId: before.id },
            _sum: { quantityOnHand: true },
          });
          const reserved = await tx.putawayTask.aggregate({
            where: {
              locationId: before.id,
              status: { notIn: ["COMPLETED", "CANCELLED"] },
            },
            _sum: { quantity: true },
          });
          requireThat(
            Number(n.capacity) >=
              (stock._sum.quantityOnHand ?? 0) + (reserved._sum.quantity ?? 0),
            "Capacity is below stock and reserved putaway",
            "CONFLICT",
            409,
          );
        }
      }
    }
    if (before && n.active === false) {
      if (kind === "warehouses")
        requireThat(
          !(await tx.warehouse.count({
            where: {
              id: before.id,
              OR: [{ zones: { some: {} } }, { goodsReceipts: { some: {} } }],
            },
          })),
          "Warehouse has dependent records; cannot deactivate",
          "CONFLICT",
          409,
        );
      if (kind === "zones")
        requireThat(
          !(await tx.storageLocation.count({ where: { zoneId: before.id } })),
          "Zone has locations; cannot deactivate",
          "CONFLICT",
          409,
        );
      if (kind === "sellers") {
        requireThat(
          !(await tx.product.count({
            where: { ownerId: before.id, active: true },
          })),
          "Deactivate seller products first",
          "CONFLICT",
          409,
        );
        requireThat(
          !(await tx.goodsReceipt.count({
            where: {
              ownerId: before.id,
              status: { notIn: ["COMPLETED", "CANCELLED"] },
            },
          })) &&
            !(await tx.order.count({
              where: {
                ownerId: before.id,
                status: { notIn: ["COMPLETED", "CANCELLED", "SHIPPED"] },
              },
            })),
          "Seller has unfinished work",
          "CONFLICT",
          409,
        );
        const users = await tx.user.findMany({
          where: { ownerId: before.id },
          select: { id: true },
        });
        await tx.authSession.updateMany({
          where: { userId: { in: users.map((u) => u.id) }, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    }
  }
  units(token: string, raw: unknown) {
    const f = unitQuery.parse(raw);
    return this.run(token, "products.read", false, async (tx, actor) => {
      const ownerFilter = actor.roles.includes("SELLER")
        ? { ownerId: { in: actor.ownerIds } }
        : {};
      const where = {
        ...ownerFilter,
        unit: { contains: f.search, mode: "insensitive" as const },
      };
      const rows = await tx.product.groupBy({
        by: ["unit"],
        where,
        orderBy: { unit: f.sortOrder },
        skip: (f.page - 1) * f.pageSize,
        take: f.pageSize,
      });
      const count = await tx.product.groupBy({ by: ["unit"], where });
      return { rows, total: count.length, page: f.page, pageSize: f.pageSize };
    });
  }
  barcode(token: string, productId: unknown, barcodeId: unknown) {
    return this.run(token, "products.read", false, async (tx, actor) => {
      const p = await this.get(
        tx,
        actor,
        "products",
        recordId.parse(productId),
      );
      const row = await tx.productBarcode.findFirst({
        where: { id: recordId.parse(barcodeId), productId: p.id },
      });
      requireThat(row, "Barcode not found", "NOT_FOUND", 404);
      return row;
    });
  }
  listBarcodes(token: string, productId: unknown, raw: unknown) {
    const id = recordId.parse(productId),
      f = unitQuery.parse(raw);
    return this.run(token, "products.read", false, async (tx, actor) => {
      await this.get(tx, actor, "products", id);
      const where = {
        productId: id,
        barcodeValue: { contains: f.search, mode: "insensitive" as const },
      };
      return {
        rows: await tx.productBarcode.findMany({
          where,
          orderBy: [{ barcodeValue: f.sortOrder }, { id: "asc" }],
          skip: (f.page - 1) * f.pageSize,
          take: f.pageSize,
        }),
        total: await tx.productBarcode.count({ where }),
        page: f.page,
        pageSize: f.pageSize,
      };
    });
  }
  saveBarcode(
    token: string,
    productId: unknown,
    raw: unknown,
    barcodeId?: unknown,
  ) {
    const id = recordId.parse(productId),
      bid = barcodeId === undefined ? undefined : recordId.parse(barcodeId),
      data = barcodeBody.parse(raw);
    return this.run(
      token,
      "products.manage_barcodes",
      true,
      async (tx, actor) => {
        const product = await this.get(tx, actor, "products", id);
        requireThat(
          !actor.roles.includes("SELLER"),
          "Seller master data is read-only",
          "FORBIDDEN",
          403,
        );
        requireThat(
          product.active === true,
          "Inactive product",
          "CONFLICT",
          409,
        );
        const before =
          bid === undefined
            ? null
            : await tx.productBarcode.findFirst({
                where: { id: bid, productId: id },
              });
        requireThat(
          bid === undefined || before,
          "Barcode not found",
          "NOT_FOUND",
          404,
        );
        const row =
          bid === undefined
            ? await tx.productBarcode.create({
                data: { ...data, productId: id },
              })
            : await tx.productBarcode.update({ where: { id: bid }, data });
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            actionType: before ? "BARCODE_UPDATED" : "BARCODE_CREATED",
            tableName: "Product_Barcodes",
            recordId: row.id,
            ...(before ? { oldValues: json(before) } : {}),
            newValues: json(row),
          },
        });
        return row;
      },
    );
  }
}
