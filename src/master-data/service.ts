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
  imageBody,
  imageQuery,
  MAX_PRODUCT_IMAGES,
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
    filters: ["ownerId", "unit", "barcode", "categoryId"],
  },
  // Category edits follow the existing internal product-editor permissions.
  "product-categories": {
    model: "productCategory",
    table: "product_categories",
    read: "products.read",
    write: "products.update",
    name: "categoryName",
    filters: ["ownerId", "parentId"],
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
// Embed at most twenty images in a deterministic cover-first gallery.
const imageOrder = [
  { isPrimary: "desc" },
  { sortOrder: "asc" },
  { id: "asc" },
] satisfies Prisma.ProductImageOrderByWithRelationInput[];
const productInclude = { category: true, images: { orderBy: imageOrder } };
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
      kind === "sellers" ||
        kind === "products" ||
        kind === "product-categories",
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
      // Include the new metadata in the existing product read contract.
      ...(kind === "products" ? { include: productInclude } : {}),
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
      "categoryId",
      "parentId",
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
      // null selects unclassified products or root categories; omission leaves that filter unused.
      if (f.categoryId !== undefined) where.categoryId = f.categoryId;
      if (f.parentId !== undefined) where.parentId = f.parentId;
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
          ...(kind === "products" ? { include: productInclude } : {}),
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
            ? await model(tx, kind).create({
                data,
                ...(kind === "products" ? { include: productInclude } : {}),
              })
            : await model(tx, kind).update({
                where: { id: key },
                data,
                ...(kind === "products" ? { include: productInclude } : {}),
              });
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
      // Check new classification and reactivation without preventing edits to archived historical metadata.
      if (
        n.categoryId != null &&
        (!before ||
          "categoryId" in patch ||
          (changed("active") && n.active === true))
      ) {
        requireThat(
          !!(await tx.productCategory.findFirst({
            where: {
              id: Number(n.categoryId),
              ownerId: Number(n.ownerId),
              active: true,
            },
          })),
          "Active category for this seller required",
          "VALIDATION",
          422,
        );
      }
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
    if (kind === "product-categories") {
      // Keep ownership fixed so moving categories cannot reveal another seller's classification.
      requireThat(
        !changed("ownerId"),
        "Category seller cannot be changed",
        "CONFLICT",
        409,
      );
      requireThat(
        !!(await tx.productOwner.findFirst({
          where: { id: Number(n.ownerId), active: true },
        })),
        "Active seller required",
        "VALIDATION",
        422,
      );
      if (n.parentId != null) {
        let ancestor = await tx.productCategory.findFirst({
          where: {
            id: Number(n.parentId),
            ownerId: Number(n.ownerId),
            active: true,
          },
        });
        requireThat(
          ancestor,
          "Active parent category for this seller required",
          "VALIDATION",
          422,
        );
        const visited = new Set<number>();
        // Traverse parents under the common write lock to reject direct and indirect cycles.
        while (ancestor) {
          requireThat(
            ancestor.id !== before?.id && !visited.has(ancestor.id),
            "Category hierarchy would contain a cycle",
            "CONFLICT",
            409,
          );
          visited.add(ancestor.id);
          ancestor =
            ancestor.parentId === null
              ? null
              : await tx.productCategory.findUnique({
                  where: { id: ancestor.parentId },
                });
        }
      }
      if (before && n.active === false) {
        // Preserve live classifications until their products and children are moved or deactivated.
        requireThat(
          !(await tx.product.count({
            where: { categoryId: before.id, active: true },
          })) &&
            !(await tx.productCategory.count({
              where: { parentId: before.id, active: true },
            })),
          "Category has active products or child categories",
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
  // Validate the visible product first, so a foreign seller's image IDs remain hidden.
  listImages(token: string, productId: unknown, raw: unknown) {
    const id = recordId.parse(productId),
      f = imageQuery.parse(raw);
    return this.run(token, "products.read", false, async (tx, actor) => {
      await this.get(tx, actor, "products", id);
      return {
        rows: await tx.productImage.findMany({
          where: { productId: id },
          orderBy: imageOrder,
          skip: (f.page - 1) * f.pageSize,
          take: f.pageSize,
        }),
        total: await tx.productImage.count({ where: { productId: id } }),
        page: f.page,
        pageSize: f.pageSize,
      };
    });
  }
  image(token: string, productId: unknown, imageId: unknown) {
    const id = recordId.parse(productId),
      iid = recordId.parse(imageId);
    return this.run(token, "products.read", false, async (tx, actor) => {
      await this.get(tx, actor, "products", id);
      const row = await tx.productImage.findFirst({
        where: { id: iid, productId: id },
      });
      requireThat(row, "Image not found", "NOT_FOUND", 404);
      return row;
    });
  }
  private async imageProduct(tx: Tx, actor: Identity, id: number) {
    // An accidentally expanded custom grant must not give external sellers master-data write access.
    requireThat(
      !actor.roles.includes("SELLER"),
      "Seller master data is read-only",
      "FORBIDDEN",
      403,
    );
    const product = await this.get(tx, actor, "products", id);
    requireThat(product.active === true, "Inactive product", "CONFLICT", 409);
    requireThat(
      !!(await tx.productOwner.findFirst({
        where: { id: Number(product.ownerId), active: true },
      })),
      "Active seller required",
      "VALIDATION",
      422,
    );
  }
  private async imageAudit(
    tx: Tx,
    actor: Identity,
    actionType: string,
    productId: number,
    imageId: number,
    before: unknown,
    after: unknown,
    previousPrimaryId: number | null,
  ) {
    const primary = await tx.productImage.findFirst({
      where: { productId, isPrimary: true },
      select: { id: true },
    });
    // Cover selection can alter another row, so record both old and new primary-image IDs.
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        actionType,
        tableName: "product_images",
        recordId: imageId,
        oldValues: json({ image: before, primaryImageId: previousPrimaryId }),
        newValues: json({ image: after, primaryImageId: primary?.id ?? null }),
      },
    });
  }
  saveImage(
    token: string,
    productId: unknown,
    raw: unknown,
    imageId?: unknown,
  ) {
    const id = recordId.parse(productId),
      iid = imageId === undefined ? undefined : recordId.parse(imageId);
    // Creation requires a URL; updates accept a nonempty subset of the same strict fields.
    const data = (iid === undefined ? imageBody : imageBody.partial()).parse(
      raw,
    );
    requireThat(
      Object.keys(data).length > 0,
      "No changes supplied",
      "VALIDATION",
      422,
    );
    return this.run(token, "products.update", true, async (tx, actor) => {
      await this.imageProduct(tx, actor, id);
      const before =
        iid === undefined
          ? null
          : await tx.productImage.findFirst({
              where: { id: iid, productId: id },
            });
      requireThat(
        iid === undefined || before,
        "Image not found",
        "NOT_FOUND",
        404,
      );
      const previous = await tx.productImage.findFirst({
        where: { productId: id, isPrimary: true },
        select: { id: true },
      });
      const count = await tx.productImage.count({ where: { productId: id } });
      if (iid === undefined) {
        // Bound embedded galleries and select the first image as the initial cover.
        requireThat(
          count < MAX_PRODUCT_IMAGES,
          "Product gallery is full",
          "CONFLICT",
          409,
        );
        data.isPrimary = count === 0 || data.isPrimary === true;
        data.sortOrder ??= count;
      }
      if (data.isPrimary === true) {
        // Demote the previous cover first to satisfy the database's one-primary-image index.
        await tx.productImage.updateMany({
          where: {
            productId: id,
            isPrimary: true,
            ...(iid ? { id: { not: iid } } : {}),
          },
          data: { isPrimary: false },
        });
      }
      let replacement: { id: number } | null = null;
      if (before?.isPrimary && data.isPrimary === false) {
        // A non-empty gallery retains a cover; demotion selects the next ordered image.
        replacement = await tx.productImage.findFirst({
          where: { productId: id, id: { not: iid } },
          orderBy: imageOrder,
          select: { id: true },
        });
        requireThat(
          replacement,
          "The only image must remain primary",
          "CONFLICT",
          409,
        );
      }
      // The complete creation schema above guarantees imageUrl in the create branch.
      const row =
        iid === undefined
          ? await tx.productImage.create({
              data: { ...data, imageUrl: data.imageUrl!, productId: id },
            })
          : await tx.productImage.update({ where: { id: iid }, data });
      if (replacement)
        await tx.productImage.update({
          where: { id: replacement.id },
          data: { isPrimary: true },
        });
      // URL uniqueness or audit failures roll back both the requested row and any cover changes.
      await this.imageAudit(
        tx,
        actor,
        before ? "PRODUCT_IMAGE_UPDATED" : "PRODUCT_IMAGE_CREATED",
        id,
        row.id,
        before,
        row,
        previous?.id ?? null,
      );
      return row;
    });
  }
  removeImage(token: string, productId: unknown, imageId: unknown) {
    const id = recordId.parse(productId),
      iid = recordId.parse(imageId);
    return this.run(token, "products.update", true, async (tx, actor) => {
      await this.imageProduct(tx, actor, id);
      const before = await tx.productImage.findFirst({
        where: { id: iid, productId: id },
      });
      requireThat(before, "Image not found", "NOT_FOUND", 404);
      const previous = await tx.productImage.findFirst({
        where: { productId: id, isPrimary: true },
        select: { id: true },
      });
      await tx.productImage.delete({ where: { id: iid } });
      if (before.isPrimary) {
        // Only the saved link is removed. Keep a cover for the remaining gallery, if one exists.
        const replacement = await tx.productImage.findFirst({
          where: { productId: id },
          orderBy: imageOrder,
          select: { id: true },
        });
        if (replacement)
          await tx.productImage.update({
            where: { id: replacement.id },
            data: { isPrimary: true },
          });
      }
      await this.imageAudit(
        tx,
        actor,
        "PRODUCT_IMAGE_DELETED",
        id,
        iid,
        before,
        null,
        previous?.id ?? null,
      );
      return { id: iid, deleted: true };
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
