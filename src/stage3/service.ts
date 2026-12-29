import { normalizeRole } from "../auth/roles.js";
import { createHash } from "node:crypto";
import { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { z } from "zod";
import {
  DomainError,
  requireThat,
  parse,
  id,
  keySchema,
  receiptInput,
  receiptListInput,
  putawayListInput,
  inspectionInput,
  putawayInput,
  completePutawayInput,
  transferInput,
  adjustmentInput,
  filterInput,
  movementInput,
  lotInput,
  expiryState,
  expiryEligible,
  shelfDays,
  warehouseDate,
  validDate,
  text,
} from "./validation.js";
type Tx = Prisma.TransactionClient;
/** INTERNAL ONLY. Constructed by the verified session adapter, never a request body/header. */
export interface Actor {
  userId: number;
}
export interface Options {
  authorizeOperation?: (tx: Tx, actor: Actor, operation: string) => Promise<void>;
  now?: () => Date;
  /** No seller access by default. Future adapter must derive ownership from trusted server data. */
  ownerIdsForUser?: (userId: number, tx: Tx) => Promise<number[]>;
}
const office = ["OFFICE_STAFF"];
const supervisors = ["SUPERVISOR", "ADMIN"];
const warehouse = ["WAREHOUSE_STAFF"];
const readers = [...office, ...supervisors, ...warehouse, "SELLER"];
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value));

function sellableLocation(location: {
  locationType: string;
  active: boolean;
  zone: { active: boolean; warehouse: { active: boolean } };
}) {
  return location.locationType === "STORAGE" && location.active &&
    location.zone.active && location.zone.warehouse.active;
}

/** Transactional domain implementation. Shared by internal callers and authenticated Receiving REST endpoints. */
export class Stage3Service {
  protected now: () => Date;
  constructor(
    protected db: PrismaClient,
    private options: Options = {},
  ) {
    this.now = options.now ?? (() => new Date());
  }
  protected async authorize(tx: Tx, actor: Actor, allowed: string[]) {
    requireThat(
      actor && Number.isSafeInteger(actor.userId) && actor.userId > 0,
      "Authenticated identity required",
      "UNAUTHENTICATED",
      401,
    );
    const user = await tx.user.findUnique({
      where: { id: actor.userId },
      include: { userRoles: { include: { role: true } } },
    });
    requireThat(
      user?.status === "ACTIVE",
      "Active account required",
      "UNAUTHENTICATED",
      401,
    );
    const roles = user.userRoles.map((r) =>
      normalizeRole(r.role.roleName),
    );
    requireThat(
      roles.some((r) => allowed.includes(r)),
      "Operation is not permitted",
      "FORBIDDEN",
      403,
    );
    return roles;
  }
  protected async audit(
    tx: Tx,
    actor: Actor,
    action: string,
    table: string,
    recordId: number,
    values: unknown,
  ) {
    await tx.auditLog.create({
      data: {
        userId: actor.userId,
        actionType: action,
        tableName: table,
        recordId,
        newValues: json(values),
        createdAt: this.now(),
      },
    });
  }
  protected async command<T>(
    actor: Actor,
    allowed: string[],
    operation: string,
    key: string,
    input: unknown,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    parse(keySchema, key);
    const hash = createHash("sha256").update(canonical(input)).digest("hex");
    try {
      return await this.db.$transaction(
        async (tx) => {
          // Coarse transaction lock is intentional for this internal MVP: all Stage 3 writers serialize.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(31003, 1)::text`;
          await this.options.authorizeOperation?.(tx, actor, operation);
          await this.authorize(tx, actor, allowed);
          const previous = await tx.inventoryRequest.findUnique({
            where: { key },
          });
          if (previous) {
            requireThat(
              previous.actorId === actor.userId &&
                previous.operation === operation &&
                previous.payloadHash === hash,
              "Request key already used for different input",
              "IDEMPOTENCY_CONFLICT",
            );
            return previous.result as T;
          }
          const result = await work(tx);
          const saved = json(result);
          await tx.inventoryRequest.create({
            data: {
              key,
              actorId: actor.userId,
              operation,
              payloadHash: hash,
              result: saved,
            },
          });
          return saved as T;
        },
        { isolationLevel: "ReadCommitted", maxWait: 10000, timeout: 20000 },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        throw new DomainError(
          "DUPLICATE",
          "Reference or unique value already exists",
          409,
        );
      throw error;
    }
  }
  protected async staff(tx: Tx, userId: number) {
    await this.authorize(tx, { userId }, warehouse);
  }
  private async receipt(tx: Tx, receiptId: number) {
    const receipt = await tx.goodsReceipt.findUnique({
      where: { id: parse(id, receiptId) },
      include: {
        items: {
          include: {
            product: true,
            lot: true,
            approval: true,
            putawayTasks: true,
          },
        },
      },
    });
    requireThat(receipt, "Receiving record not found", "NOT_FOUND", 404);
    return receipt;
  }
  private async activeReceiptMasters(tx: Tx, ownerId: number, warehouseId: number) {
    requireThat(
      await tx.productOwner.findFirst({ where: { id: ownerId, active: true } }),
      "Active seller required", "VALIDATION", 422,
    );
    requireThat(
      await tx.warehouse.findFirst({ where: { id: warehouseId, active: true } }),
      "Active receiving warehouse required", "VALIDATION", 422,
    );
  }
  protected async confirmProduct(tx: Tx, productId: number, scan: { barcode?: string; sku?: string }) {
    requireThat(Boolean(scan.barcode) !== Boolean(scan.sku), "Provide exactly one barcode or SKU", "VALIDATION", 422);
    const product = await tx.product.findUnique({ where: { id: productId } });
    requireThat(product?.active, "Active product required", "VALIDATION", 422);
    const barcode = scan.barcode
      ? await tx.productBarcode.findUnique({ where: { barcodeValue: scan.barcode } })
      : null;
    requireThat(scan.barcode ? barcode?.productId === productId : product.sku === scan.sku,
      scan.barcode ? "Barcode does not match receiving product" : "SKU does not match receiving product", "VALIDATION", 422);
  }
  private async createInside(
    tx: Tx,
    actor: Actor,
    input: z.output<typeof receiptInput>,
  ) {
    requireThat(
      await tx.productOwner.findFirst({ where: { id: input.ownerId, active: true } }),
      "Product owner not found",
      "VALIDATION",
      422,
    );
    requireThat(
      await tx.warehouse.findFirst({ where: { id: input.warehouseId, active: true } }),
      "Warehouse not found",
      "VALIDATION",
      422,
    );
    requireThat(
      new Set(input.items.map((i) => i.sku)).size === input.items.length,
      "Duplicate SKU in receipt",
      "VALIDATION",
      422,
    );
    const items: { productId: number; expectedQuantity: number }[] = [];
    for (const item of input.items) {
      const product = await tx.product.findUnique({
        where: { ownerId_sku: { ownerId: input.ownerId, sku: item.sku } },
      });
      requireThat(
        product?.active,
        `SKU ${item.sku} does not belong to this owner`,
        "VALIDATION",
        422,
      );
      items.push({
        productId: product.id,
        expectedQuantity: item.expectedQuantity,
      });
    }
    const receipt = await tx.goodsReceipt.create({
      data: {
        ownerId: input.ownerId,
        warehouseId: input.warehouseId,
        referenceNo: input.referenceNo,
        notes: input.notes,
        status: input.draft ? "DRAFT" : "PENDING",
        createdById: actor.userId,
        items: { create: items },
      },
      include: { items: true },
    });
    await this.audit(
      tx,
      actor,
      "RECEIPT_CREATED",
      "Goods_Receipts",
      receipt.id,
      input,
    );
    return receipt;
  }
  createReceipt(actor: Actor, key: string, raw: unknown) {
    const input = parse(receiptInput, raw);
    return this.command(actor, office, "CREATE_RECEIPT", key, input, (tx) =>
      this.createInside(tx, actor, input),
    );
  }
  importReceipts(actor: Actor, key: string, raw: unknown) {
    const input = parse(z.array(receiptInput).min(1).max(2000), raw);
    requireThat(
      input.reduce((n, r) => n + r.items.length, 0) <= 2000,
      "Import exceeds 2000 rows",
      "VALIDATION",
      422,
    );
    return this.command(
      actor,
      office,
      "IMPORT_RECEIPTS",
      key,
      input,
      async (tx) => {
        const records = [];
        for (const [index, row] of input.entries()) {
          try {
            records.push(await this.createInside(tx, actor, row));
          } catch (error) {
            if (error instanceof DomainError)
              throw new DomainError(
                error.code,
                `Record ${index + 1}: ${error.message}`,
                error.status,
              );
            throw error;
          }
        }
        return { records, count: records.length };
      },
    );
  }
  updateDraft(actor: Actor, key: string, receiptId: number, raw: unknown) {
    const input = parse(receiptInput, raw);
    return this.command(
      actor,
      office,
      "UPDATE_DRAFT",
      key,
      { receiptId, input },
      async (tx) => {
        const receipt = await this.receipt(tx, receiptId);
        requireThat(receipt.status === "DRAFT", "Only drafts may be edited");
        await this.activeReceiptMasters(tx, receipt.ownerId, receipt.warehouseId);
        requireThat(
          input.ownerId === receipt.ownerId &&
            input.warehouseId === receipt.warehouseId &&
            input.referenceNo === receipt.referenceNo,
          "Owner, warehouse and reference cannot change on a draft",
        );
        requireThat(
          new Set(input.items.map((i) => i.sku)).size === input.items.length,
          "Duplicate SKU",
          "VALIDATION",
          422,
        );
        const items = [];
        for (const line of input.items) {
          const product = await tx.product.findUnique({
            where: { ownerId_sku: { ownerId: receipt.ownerId, sku: line.sku } },
          });
          requireThat(product?.active, "Invalid or inactive owner SKU", "VALIDATION", 422);
          items.push({
            productId: product.id,
            expectedQuantity: line.expectedQuantity,
          });
        }
        await tx.goodsReceiptItem.deleteMany({ where: { grnId: receiptId } });
        const result = await tx.goodsReceipt.update({
          where: { id: receiptId },
          data: {
            notes: input.notes,
            status: input.draft ? "DRAFT" : "PENDING",
            items: { create: items },
          },
          include: { items: true },
        });
        await this.audit(
          tx,
          actor,
          "DRAFT_UPDATED",
          "Goods_Receipts",
          receiptId,
          input,
        );
        return result;
      },
    );
  }
  assignReceipt(
    actor: Actor,
    key: string,
    receiptId: number,
    assignedToId: number,
  ) {
    parse(id, assignedToId);
    return this.command(
      actor,
      supervisors,
      "ASSIGN_RECEIPT",
      key,
      { receiptId, assignedToId },
      async (tx) => {
        const receipt = await this.receipt(tx, receiptId);
        requireThat(
          ["PENDING", "ASSIGNED", "RECEIVING", "AWAITING_APPROVAL"].includes(
            receipt.status,
          ),
          "Receipt cannot be assigned in this state",
        );
        await this.staff(tx, assignedToId);
        const result = await tx.goodsReceipt.update({
          where: { id: receiptId },
          data: {
            receivedById: assignedToId,
            status: receipt.status === "PENDING" ? "ASSIGNED" : receipt.status,
          },
        });
        await this.audit(
          tx,
          actor,
          "RECEIPT_ASSIGNED",
          "Goods_Receipts",
          receiptId,
          { assignedToId },
        );
        return result;
      },
    );
  }
  private async resolveLot(
    tx: Tx,
    product: { id: number; tracksLot: boolean; tracksExpiry: boolean },
    number?: string,
    date?: string,
  ) {
    requireThat(
      !(product.tracksLot || product.tracksExpiry) || !!number,
      "Lot number required",
      "VALIDATION",
      422,
    );
    requireThat(
      !product.tracksExpiry || !!date,
      "Expiry date required",
      "VALIDATION",
      422,
    );
    requireThat(
      !date || !!number,
      "Expiry requires a lot number",
      "VALIDATION",
      422,
    );
    if (!number) return null;
    const expiryDate = date ? validDate(date) : null;
    const existing = await tx.inventoryLot.findUnique({
      where: {
        productId_lotNumber: { productId: product.id, lotNumber: number },
      },
    });
    if (existing) {
      requireThat(
        existing.expiryDate?.toISOString() === expiryDate?.toISOString(),
        "Existing lot has a different expiry date",
        "LOT_CONFLICT",
      );
      return existing;
    }
    return tx.inventoryLot.create({
      data: { productId: product.id, lotNumber: number, expiryDate },
    });
  }
  receive(actor: Actor, key: string, receiptId: number, raw: unknown) {
    const input = parse(inspectionInput, raw);
    return this.command(
      actor,
      warehouse,
      "RECEIVE",
      key,
      { receiptId, input },
      async (tx) => {
        const receipt = await this.receipt(tx, receiptId);
        requireThat(
          receipt.receivedById === actor.userId,
          "Only assigned warehouse staff may receive",
          "FORBIDDEN",
          403,
        );
        requireThat(
          ["ASSIGNED", "RECEIVING", "AWAITING_APPROVAL"].includes(
            receipt.status,
          ),
          "Receipt is not open for receiving",
        );
        const item = receipt.items.find((i) => i.id === input.itemId);
        requireThat(item, "Item does not belong to receipt", "VALIDATION", 422);
        requireThat(!item.inspectionComplete, "Inspection is already final");
        await this.activeReceiptMasters(tx, receipt.ownerId, receipt.warehouseId);
        await this.confirmProduct(tx, item.productId, input);
        requireThat(
          item.product.ownerId === receipt.ownerId,
          "Product owner mismatch",
          "VALIDATION",
          422,
        );
        requireThat(
          input.receivedQuantity ===
            input.acceptedQuantity +
              input.rejectedQuantity +
              input.damagedQuantity,
          "Received must equal accepted + rejected + damaged",
          "VALIDATION",
          422,
        );
        requireThat(
          input.receivedQuantity >= item.receivedQuantity,
          "Cumulative receiving quantity cannot decrease",
        );
        requireThat(
          !input.damagedQuantity || !!input.damageReason,
          "Damage reason required",
          "VALIDATION",
          422,
        );
        const lot = await this.resolveLot(
          tx,
          item.product,
          input.lotNumber,
          input.expiryDate,
        );
        requireThat(
          !item.receivedQuantity || item.lotId === (lot?.id ?? null),
          "Cannot change the lot after receiving begins",
        );
        const expired =
          expiryState(lot?.expiryDate ?? null, this.now()) === "EXPIRED";
        requireThat(
          (!expired && input.condition === "GOOD") ||
            input.acceptedQuantity === 0,
          "Expired, wrong-batch or incorrect products cannot be accepted",
          "VALIDATION",
          422,
        );
        const discrepancy =
          input.receivedQuantity !== item.expectedQuantity ||
          input.rejectedQuantity > 0 ||
          input.damagedQuantity > 0 ||
          input.condition !== "GOOD" ||
          expired;
        let approvalId: number | null = null;
        if (input.final && discrepancy) {
          const approval = await tx.approvalRequest.create({
            data: {
              requestedById: actor.userId,
              requestType: "RECEIVING_DISCREPANCY",
              goodsReceiptItemId: item.id,
              referenceId: item.id,
              reason:
                input.inspectionNotes ??
                `Expected ${item.expectedQuantity}; received ${input.receivedQuantity}; damaged ${input.damagedQuantity}`,
              status: "PENDING",
            },
          });
          approvalId = approval.id;
        }
        const updated = await tx.goodsReceiptItem.update({
          where: { id: item.id },
          data: {
            lotId: lot?.id,
            receivedQuantity: input.receivedQuantity,
            acceptedQuantity: input.acceptedQuantity,
            rejectedQuantity: input.rejectedQuantity,
            damagedQuantity: input.damagedQuantity,
            inspectionComplete: input.final,
            inspectionNotes: input.inspectionNotes,
            damageReason: input.damageReason,
            condition: expired ? "EXPIRED" : input.condition,
            approvalId,
          },
        });
        await tx.goodsReceipt.update({
          where: { id: receiptId },
          data: {
            status:
              approvalId ||
              receipt.items.some((i) => i.approval?.status === "PENDING")
                ? "AWAITING_APPROVAL"
                : "RECEIVING",
          },
        });
        await this.audit(
          tx,
          actor,
          "RECEIVING_INSPECTED",
          "Goods_Receipt_Items",
          item.id,
          input,
        );
        return updated;
      },
    );
  }
  reviewDiscrepancy(
    actor: Actor,
    key: string,
    itemId: number,
    approve: boolean,
    reason: string,
  ) {
    parse(id, itemId);
    parse(z.boolean(), approve);
    parse(text, reason);
    return this.command(
      actor,
      supervisors,
      "REVIEW_RECEIVING",
      key,
      { itemId, approve, reason },
      async (tx) => {
        const item = await tx.goodsReceiptItem.findUnique({
          where: { id: itemId },
          include: { approval: true, goodsReceipt: true },
        });
        requireThat(
          item?.inspectionComplete && item.approval?.status === "PENDING",
          "No pending inspection approval",
        );
        requireThat(
          item.approval.requestedById !== actor.userId,
          "Requester cannot approve their own exception",
          "FORBIDDEN",
          403,
        );
        requireThat(
          ["AWAITING_APPROVAL", "RECEIVING"].includes(item.goodsReceipt.status),
          "Receipt already finalized",
        );
        await tx.approvalRequest.update({
          where: { id: item.approval.id },
          data: {
            status: approve ? "APPROVED" : "REJECTED",
            approvedById: actor.userId,
            approvedAt: this.now(),
          },
        });
        if (!approve)
          await tx.goodsReceiptItem.update({
            where: { id: item.id },
            data: {
              rejectedQuantity: item.rejectedQuantity + item.acceptedQuantity,
              acceptedQuantity: 0,
            },
          });
        await this.audit(
          tx,
          actor,
          "RECEIVING_REVIEWED",
          "Goods_Receipt_Items",
          item.id,
          { approve, reason },
        );
        return { itemId, approve };
      },
    );
  }
  completeReceiving(actor: Actor, key: string, receiptId: number) {
    return this.command(
      actor,
      [...warehouse, ...supervisors],
      "COMPLETE_RECEIVING",
      key,
      { receiptId },
      async (tx) => {
        const receipt = await this.receipt(tx, receiptId);
        const roles = await this.authorize(tx, actor, [
          ...warehouse,
          ...supervisors,
        ]);
        requireThat(
          roles.some((r) => supervisors.includes(r)) ||
            receipt.receivedById === actor.userId,
          "Only assigned staff may complete receiving",
          "FORBIDDEN",
          403,
        );
        requireThat(
          ["RECEIVING", "AWAITING_APPROVAL"].includes(receipt.status),
          "Receipt already finalized or not inspected",
        );
        requireThat(
          receipt.items.every(
            (i) =>
              i.inspectionComplete &&
              (!i.approval || i.approval.status !== "PENDING"),
          ),
          "All inspections and discrepancy reviews must be completed",
        );
        await this.activeReceiptMasters(tx, receipt.ownerId, receipt.warehouseId);
        for (const item of receipt.items) {
          requireThat(item.product.active, "Active product required", "VALIDATION", 422);
          requireThat(
            !item.acceptedQuantity ||
              expiryState(item.lot?.expiryDate ?? null, this.now()) !==
                "EXPIRED",
            "Accepted stock has expired; receiving must be reviewed",
          );
          if (item.acceptedQuantity)
            await tx.stockMovement.create({
              data: {
                productId: item.productId,
                lotId: item.lotId,
                quantity: item.acceptedQuantity,
                movementType: "RECEIVING",
                referenceType: "Goods_Receipt_Items",
                referenceId: item.id,
                createdById: actor.userId,
              },
            });
        }
        const accepted = receipt.items.some((i) => i.acceptedQuantity > 0);
        const result = await tx.goodsReceipt.update({
          where: { id: receiptId },
          data: {
            status: accepted ? "READY_FOR_PUTAWAY" : "COMPLETED",
            receivedAt: this.now(),
            completedAt: accepted ? null : this.now(),
          },
        });
        await this.audit(
          tx,
          actor,
          "RECEIVING_FINALIZED",
          "Goods_Receipts",
          receiptId,
          { status: result.status },
        );
        return result;
      },
    );
  }
  cancelReceipt(actor: Actor, key: string, receiptId: number) {
    return this.command(
      actor,
      [...office, ...supervisors],
      "CANCEL_RECEIPT",
      key,
      { receiptId },
      async (tx) => {
        const receipt = await this.receipt(tx, receiptId);
        requireThat(
          ["DRAFT", "PENDING", "ASSIGNED"].includes(receipt.status) &&
            receipt.items.every(
              (i) => i.receivedQuantity === 0 && !i.inspectionComplete,
            ),
          "Cannot cancel inspected or received stock",
        );
        const result = await tx.goodsReceipt.update({
          where: { id: receiptId },
          data: { status: "CANCELLED" },
        });
        await this.audit(
          tx,
          actor,
          "RECEIPT_CANCELLED",
          "Goods_Receipts",
          receiptId,
          {},
        );
        return result;
      },
    );
  }
  private async location(tx: Tx, locationId: number) {
    const location = await tx.storageLocation.findUnique({
      where: { id: parse(id, locationId) },
      include: { zone: { include: { warehouse: true } } },
    });
    requireThat(location?.active && location.zone.active && location.zone.warehouse.active, "Active storage location, zone and warehouse required", "VALIDATION", 422);
    return location;
  }
  private async capacity(
    tx: Tx,
    locationId: number,
    additional: number,
    excludeTask?: number,
  ) {
    const location = await this.location(tx, locationId);
    if (location.capacity === null) return;
    requireThat(
      location.capacity >= 0,
      "Location capacity is invalid",
      "VALIDATION",
      422,
    );
    const onHand = await tx.inventoryBalance.aggregate({
      where: { locationId },
      _sum: { quantityOnHand: true },
    });
    const reserved = await tx.putawayTask.aggregate({
      where: {
        locationId,
        status: "ASSIGNED",
        ...(excludeTask ? { id: { not: excludeTask } } : {}),
      },
      _sum: { quantity: true },
    });
    requireThat(
      (onHand._sum.quantityOnHand ?? 0) +
        (reserved._sum.quantity ?? 0) +
        additional <=
        location.capacity,
      "Storage location capacity exceeded",
      "CAPACITY",
    );
  }
  createPutaway(actor: Actor, key: string, raw: unknown) {
    const input = parse(putawayInput, raw);
    return this.command(
      actor,
      supervisors,
      "CREATE_PUTAWAY",
      key,
      input,
      async (tx) => {
        const item = await tx.goodsReceiptItem.findUnique({
          where: { id: input.receiptItemId },
          include: { goodsReceipt: true, putawayTasks: true, lot: true, product: true },
        });
        requireThat(item, "Receiving item not found", "NOT_FOUND", 404);
        await this.activeReceiptMasters(tx, item.goodsReceipt.ownerId, item.goodsReceipt.warehouseId);
        requireThat(item.product.active, "Active product required", "VALIDATION", 422);
        requireThat(
          ["READY_FOR_PUTAWAY", "PUTAWAY_IN_PROGRESS"].includes(
            item.goodsReceipt.status,
          ),
          "Receiving must be finalized before putaway",
        );
        requireThat(
          expiryState(item.lot?.expiryDate ?? null, this.now()) !== "EXPIRED",
          "Expired stock cannot be put away as sellable stock",
        );
        requireThat(
          item.putawayTasks.reduce((n, t) => n + t.quantity, 0) +
            input.quantity <=
            item.acceptedQuantity,
          "Putaway exceeds accepted quantity",
        );
        const location = await this.location(tx, input.locationId);
        requireThat(sellableLocation(location), "Normal putaway requires STORAGE", "VALIDATION", 422);
        requireThat(
          location.zone.warehouseId === item.goodsReceipt.warehouseId,
          "Destination is outside receiving warehouse",
          "VALIDATION",
          422,
        );
        await this.staff(tx, input.assignedToId);
        await this.capacity(tx, input.locationId, input.quantity);
        const { receiptItemId, ...taskInput } = input;
        const task = await tx.putawayTask.create({ data: { ...taskInput, grnItemId: receiptItemId } });
        await tx.goodsReceipt.update({
          where: { id: item.grnId },
          data: { status: "PUTAWAY_IN_PROGRESS" },
        });
        await this.audit(
          tx,
          actor,
          "PUTAWAY_CREATED",
          "Putaway_Tasks",
          task.id,
          input,
        );
        return task;
      },
    );
  }
  assignPutaway(
    actor: Actor,
    key: string,
    taskId: number,
    assignedToId: number,
  ) {
    parse(id, taskId);
    parse(id, assignedToId);
    return this.command(
      actor,
      supervisors,
      "ASSIGN_PUTAWAY",
      key,
      { taskId, assignedToId },
      async (tx) => {
        const task = await tx.putawayTask.findUnique({ where: { id: taskId } });
        requireThat(task?.status === "ASSIGNED", "Task cannot be reassigned");
        await this.staff(tx, assignedToId);
        const result = await tx.putawayTask.update({
          where: { id: taskId },
          data: { assignedToId },
        });
        await this.audit(
          tx,
          actor,
          "PUTAWAY_ASSIGNED",
          "Putaway_Tasks",
          taskId,
          { assignedToId },
        );
        return result;
      },
    );
  }
  private async balance(
    tx: Tx,
    productId: number,
    locationId: number,
    lotId: number | null,
    delta: number,
  ) {
    const existing = await tx.inventoryBalance.findFirst({
      where: { productId, locationId, lotId },
    });
    requireThat(
      (existing?.quantityOnHand ?? 0) + delta >=
        (existing?.quantityAllocated ?? 0),
      "Insufficient unallocated stock",
      "INSUFFICIENT_STOCK",
    );
    if (existing)
      return tx.inventoryBalance.update({
        where: { id: existing.id },
        data: { quantityOnHand: { increment: delta } },
      });
    requireThat(delta > 0, "Inventory balance not found", "INSUFFICIENT_STOCK");
    return tx.inventoryBalance.create({
      data: { productId, locationId, lotId, quantityOnHand: delta },
    });
  }
  completePutaway(actor: Actor, key: string, raw: unknown) {
    const input = parse(completePutawayInput, raw);
    return this.command(
      actor,
      warehouse,
      "COMPLETE_PUTAWAY",
      key,
      input,
      async (tx) => {
        const task = await tx.putawayTask.findUnique({
          where: { id: input.taskId },
          include: {
            goodsReceiptItem: { include: { lot: true, goodsReceipt: true, product: true } },
            location: { include: { zone: true } },
          },
        });
        requireThat(task, "Putaway task not found", "NOT_FOUND", 404);
        requireThat(
          task.assignedToId === actor.userId,
          "Only assigned staff may complete this task",
          "FORBIDDEN",
          403,
        );
        requireThat(task.status === "ASSIGNED", "Task is already complete");
        requireThat(task.location.locationType === "STORAGE", "Normal putaway requires STORAGE", "VALIDATION", 422);
        await this.activeReceiptMasters(tx, task.goodsReceiptItem.goodsReceipt.ownerId, task.goodsReceiptItem.goodsReceipt.warehouseId);
        requireThat(task.goodsReceiptItem.product.active, "Active product required", "VALIDATION", 422);
        requireThat(["READY_FOR_PUTAWAY", "PUTAWAY_IN_PROGRESS"].includes(task.goodsReceiptItem.goodsReceipt.status), "Receipt is not open for putaway");
        // Internal callers retain the existing product-ID contract; HTTP requires a scan.
        if (input.barcode || input.sku) await this.confirmProduct(tx, task.goodsReceiptItem.productId, input);
        requireThat(
          input.productId === task.goodsReceiptItem.productId &&
            input.lotId === task.goodsReceiptItem.lotId &&
            input.locationCode === task.location.locationCode &&
            input.quantity === task.quantity,
          "Product, lot, location scan or quantity mismatch",
          "VALIDATION",
          422,
        );
        requireThat(
          task.location.zone.warehouseId === task.goodsReceiptItem.goodsReceipt.warehouseId,
          "Wrong warehouse",
          "VALIDATION",
          422,
        );
        requireThat(
          expiryState(task.goodsReceiptItem.lot?.expiryDate ?? null, this.now()) !==
            "EXPIRED",
          "Expired stock cannot become available",
        );
        await this.capacity(tx, task.locationId, task.quantity, task.id);
        await this.balance(
          tx,
          task.goodsReceiptItem.productId,
          task.locationId,
          task.goodsReceiptItem.lotId,
          task.quantity,
        );
        await tx.stockMovement.create({
          data: {
            productId: task.goodsReceiptItem.productId,
            lotId: task.goodsReceiptItem.lotId,
            toLocationId: task.locationId,
            quantity: task.quantity,
            movementType: "PUTAWAY",
            referenceType: "Putaway_Tasks",
            referenceId: task.id,
            createdById: actor.userId,
          },
        });
        const result = await tx.putawayTask.update({
          where: { id: task.id },
          data: { status: "COMPLETED", completedAt: this.now() },
        });
        const receipt = await this.receipt(tx, task.goodsReceiptItem.grnId);
        const allStored = receipt.items.every(
          (i) =>
            i.putawayTasks
              .filter((t) => t.status === "COMPLETED")
              .reduce((n, t) => n + t.quantity, 0) === i.acceptedQuantity,
        );
        if (allStored)
          await tx.goodsReceipt.update({
            where: { id: receipt.id },
            data: { status: "COMPLETED", completedAt: this.now() },
          });
        await this.audit(
          tx,
          actor,
          "PUTAWAY_COMPLETED",
          "Putaway_Tasks",
          task.id,
          input,
        );
        return result;
      },
    );
  }
  transfer(actor: Actor, key: string, raw: unknown) {
    const input = parse(transferInput, raw);
    return this.command(
      actor,
      supervisors,
      "TRANSFER",
      key,
      input,
      async (tx) => {
        const source = await tx.inventoryBalance.findUnique({
          where: { id: input.balanceId },
          include: { product: { include: { owner: true } } },
        });
        requireThat(source, "Source balance not found", "NOT_FOUND", 404);
        requireThat(
          source.locationId !== input.destinationId,
          "Source and destination must differ",
          "VALIDATION",
          422,
        );
        const origin = await this.location(tx, source.locationId);
        const destination = await this.location(tx, input.destinationId);
        requireThat(origin.locationType !== "QUARANTINE" && destination.locationType !== "QUARANTINE",
          "Restricted locations cannot participate in ordinary transfers", "VALIDATION", 422);
        requireThat(source.product.active && source.product.owner.active,
          "Active product and seller required", "VALIDATION", 422);
        requireThat(origin.zone.warehouseId === destination.zone.warehouseId,
          "Internal transfers require the same warehouse", "VALIDATION", 422);
        await this.capacity(tx, input.destinationId, input.quantity);
        await this.balance(
          tx,
          source.productId,
          source.locationId,
          source.lotId,
          -input.quantity,
        );
        const target = await this.balance(
          tx,
          source.productId,
          input.destinationId,
          source.lotId,
          input.quantity,
        );
        const movement = await tx.stockMovement.create({
          data: {
            productId: source.productId,
            lotId: source.lotId,
            fromLocationId: source.locationId,
            toLocationId: input.destinationId,
            quantity: input.quantity,
            movementType: "TRANSFER",
            referenceType: "Inventory_Balances",
            referenceId: source.id,
            createdById: actor.userId,
            reason: input.reason,
          },
        });
        await this.audit(
          tx,
          actor,
          "STOCK_TRANSFERRED",
          "Stock_Movements",
          movement.id,
          input,
        );
        return target;
      },
    );
  }
  async adjust(actor: Actor, key: string, raw: unknown) {
    const input = parse(adjustmentInput, raw);
    // Legacy trusted service callers only. Session-backed operations must use approval.
    requireThat(!this.options.authorizeOperation, "Approval required", "FORBIDDEN", 403);
    return this.command(actor, supervisors, "ADJUSTMENT", key, input, async tx => {
      await this.validateCorrection(tx, input);
      return (await this.applyCorrection(tx, actor, input)).balance;
    });
  }

  protected async validateCorrection(tx: Tx, input: z.infer<typeof adjustmentInput>) {
    const product = await tx.product.findUnique({
      where: { id: input.productId }, include: { owner: true },
    });
    requireThat(product?.active && product.owner.active, "Active product required", "VALIDATION", 422);
    await this.location(tx, input.locationId);
    const lot = input.lotId
      ? await tx.inventoryLot.findUnique({ where: { id: input.lotId } })
      : null;
    requireThat(
      !input.lotId || lot?.productId === product.id,
      "Lot does not belong to product",
      "VALIDATION",
      422,
    );
    requireThat(
      !(product.tracksLot || product.tracksExpiry) || !!lot,
      "Tracked product requires an existing lot",
      "VALIDATION",
      422,
    );
    requireThat(!product.tracksExpiry || !!lot?.expiryDate, "Expiry-tracked product requires a dated lot", "VALIDATION", 422);
    if (input.direction === "IN") {
      requireThat(
        expiryState(lot?.expiryDate ?? null, this.now()) !== "EXPIRED",
        "Expired stock cannot be adjusted into sellable inventory",
      );
      await this.capacity(tx, input.locationId, input.quantity);
    }
  }

  protected async applyCorrection(tx: Tx, actor: Actor, input: z.infer<typeof adjustmentInput>, approvalId?: number) {
    const balance = await this.balance(
      tx,
      input.productId,
      input.locationId,
      input.lotId,
      input.direction === "IN" ? input.quantity : -input.quantity,
    );
    const movement = await tx.stockMovement.create({
      data: {
        productId: input.productId,
        lotId: input.lotId,
        quantity: input.quantity,
        movementType:
          input.direction === "IN" ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT",
        fromLocationId: input.direction === "OUT" ? input.locationId : null,
        toLocationId: input.direction === "IN" ? input.locationId : null,
        referenceType: approvalId ? "approval_requests" : "Inventory_Balances",
        referenceId: approvalId ?? balance.id,
        createdById: actor.userId,
        // Sellers can read movements. Keep internal notes on the approval and audit only.
        reason: approvalId ? "Approved stock adjustment" : input.reason,
      },
    });
    await this.audit(
      tx,
      actor,
      "STOCK_ADJUSTED",
      "Stock_Movements",
      movement.id,
      input,
    );
    return { balance, movement };
  }
  protected async scope(tx: Tx, actor: Actor, permission: string) {
    await this.options.authorizeOperation?.(tx, actor, permission);
    const roles = await this.authorize(tx, actor, readers);
    if (roles.some((r) => [...office, ...supervisors].includes(r)))
      return { owners: undefined, assigned: false };
    if (roles.includes("WAREHOUSE_STAFF"))
      return { owners: undefined, assigned: true };
    requireThat(
      this.options.ownerIdsForUser,
      "Seller ownership is not configured",
      "FORBIDDEN",
      403,
    );
    const owners = await this.options.ownerIdsForUser(actor.userId, tx);
    requireThat(
      owners.length > 0 &&
        owners.every((n) => Number.isSafeInteger(n) && n > 0),
      "No authorized seller ownership",
      "FORBIDDEN",
      403,
    );
    return { owners, assigned: false };
  }
  listReceipts(actor: Actor, raw: unknown = {}) {
    const filter = parse(receiptListInput, raw);
    return this.db.$transaction(
      async (tx) => {
        const scope = await this.scope(tx, actor, "receiving.read");
        if (scope.owners && filter.ownerId)
          requireThat(
            scope.owners.includes(filter.ownerId),
            "Seller owner is not authorized",
            "FORBIDDEN",
            403,
          );
        const where: Prisma.GoodsReceiptWhereInput = {
          ownerId:
            filter.ownerId ?? (scope.owners ? { in: scope.owners } : undefined),
          receivedById: scope.assigned ? actor.userId : filter.assignedToId,
          warehouseId: filter.warehouseId,
          status: filter.status,
          ...(filter.search ? { OR: [
            { referenceNo: { contains: filter.search, mode: "insensitive" } },
            { items: { some: { product: { OR: [
              { sku: { contains: filter.search, mode: "insensitive" } },
              { productName: { contains: filter.search, mode: "insensitive" } },
            ] } } } },
          ] } : {}),
        };
        return {
          total: await tx.goodsReceipt.count({ where }),
          page: filter.page,
          pageSize: filter.pageSize,
          rows: await tx.goodsReceipt.findMany({
            where,
            include: {
              items: {
                include: { lot: true, approval: true, putawayTasks: true },
              },
            },
            orderBy: [{ [filter.sort]: filter.direction }, { id: filter.direction }],
            skip: (filter.page - 1) * filter.pageSize,
            take: filter.pageSize,
          }),
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }
  getReceipt(actor: Actor, receiptId: number) {
    return this.db.$transaction(async (tx) => {
      const scope = await this.scope(tx, actor, "receiving.read");
      const receipt = await this.receipt(tx, receiptId);
      requireThat(
        (!scope.owners || scope.owners.includes(receipt.ownerId)) &&
          (!scope.assigned || receipt.receivedById === actor.userId),
        "Receiving record not found",
        "NOT_FOUND",
        404,
      );
      return receipt;
    });
  }
  listPutaway(actor: Actor, raw: unknown = {}, pageSize = 25) {
    const filter = parse(putawayListInput, typeof raw === "number" ? { page: raw, pageSize } : raw);
    return this.db.$transaction(async (tx) => {
      const scope = await this.scope(tx, actor, "putaway.read");
      const where: Prisma.PutawayTaskWhereInput = {
        assignedToId: scope.assigned ? actor.userId : filter.assignedToId,
        status: filter.status, locationId: filter.locationId,
        goodsReceiptItem: { grnId: filter.receiptId, goodsReceipt: {
          warehouseId: filter.warehouseId,
          ownerId: scope.owners ? { in: scope.owners } : undefined,
        } },
      };
      return {
        total: await tx.putawayTask.count({ where }), page: filter.page, pageSize: filter.pageSize,
        rows: await tx.putawayTask.findMany({ where,
          include: { goodsReceiptItem: { include: { lot: true, product: true } }, location: { include: { zone: true } } },
          orderBy: { id: filter.direction }, skip: (filter.page - 1) * filter.pageSize, take: filter.pageSize,
        }),
      };
    }, { isolationLevel: "RepeatableRead" });
  }
  getPutaway(actor: Actor, taskId: number) {
    parse(id, taskId);
    return this.db.$transaction(async (tx) => {
      const scope = await this.scope(tx, actor, "putaway.read");
      const task = await tx.putawayTask.findFirst({ where: {
        id: taskId, assignedToId: scope.assigned ? actor.userId : undefined,
        goodsReceiptItem: scope.owners ? { goodsReceipt: { ownerId: { in: scope.owners } } } : undefined,
      }, include: { goodsReceiptItem: { include: { lot: true, product: true, goodsReceipt: true } },
        location: { include: { zone: true } } } });
      requireThat(task, "Putaway task not found", "NOT_FOUND", 404);
      return task;
    });
  }
  resolveBarcode(actor: Actor, receiptId: number, barcode: string) {
    parse(text, barcode);
    return this.db.$transaction(async (tx) => {
      const scope = await this.scope(tx, actor, "receiving.read");
      const receipt = await this.receipt(tx, receiptId);
      requireThat(
        (!scope.owners || scope.owners.includes(receipt.ownerId)) &&
          (!scope.assigned || receipt.receivedById === actor.userId),
        "Receiving record not found",
        "NOT_FOUND",
        404,
      );
      const result = await tx.productBarcode.findUnique({
        where: { barcodeValue: barcode },
        include: { product: true },
      });
      requireThat(
        result && receipt.items.some((i) => i.productId === result.productId),
        "Barcode is not part of this receipt",
        "NOT_FOUND",
        404,
      );
      return result.product;
    });
  }
  async resolveSku(actor: Actor, receiptId: number, sku: string) {
    parse(z.string().trim().min(1).max(100), sku);
    const receipt = await this.getReceipt(actor, receiptId);
    const item = receipt.items.find((i) => i.product.sku === sku);
    requireThat(item, "SKU is not part of this receipt", "NOT_FOUND", 404);
    return item.product;
  }
  inventory(actor: Actor, raw: unknown = {}, balanceId?: number, groupBy?: "product" | "seller" | "warehouse" | "location", monitorExpiry = false) {
    const filter = parse(filterInput, raw);
    return this.db.$transaction(
      async (tx) => {
        const scope = await this.scope(tx, actor, "inventory.read");
        requireThat(
          !scope.assigned,
          "Warehouse staff access is limited to assigned tasks",
          "FORBIDDEN",
          403,
        );
        if (scope.owners && filter.ownerId)
          requireThat(
            scope.owners.includes(filter.ownerId),
            "Seller owner is not authorized",
            "FORBIDDEN",
            403,
          );
        if (monitorExpiry) await this.options.authorizeOperation?.(tx, actor, "inventory.expiry.read");
        const now = this.now();
        const where: Prisma.ProductWhereInput = {
          id: filter.productId, sku: filter.sku,
          barcodes: filter.barcode ? { some: { barcodeValue: filter.barcode } } : undefined,
          inventoryBalances: balanceId ? { some: { id: balanceId } } : undefined,
          ownerId:
            filter.ownerId ?? (scope.owners ? { in: scope.owners } : undefined),
        };
        if (filter.search)
          where.OR = [
            { productName: { contains: filter.search, mode: "insensitive" } },
            { sku: { contains: filter.search, mode: "insensitive" } },
            {
              barcodes: { some: { barcodeValue: { contains: filter.search } } },
            },
          ];
        const lot = {
          id: filter.lotId, lotNumber: filter.batch ? { contains: filter.batch } : undefined,
          expiryDate: filter.expiryFrom || filter.expiryTo ? {
            gte: filter.expiryFrom ? validDate(filter.expiryFrom) : undefined,
            lte: filter.expiryTo ? validDate(filter.expiryTo) : undefined,
          } : undefined,
        };
        const lotFilter = filter.lotId || filter.batch || filter.expiryFrom || filter.expiryTo ? lot : undefined;
        const products = await tx.product.findMany({
          where,
          include: {
            owner: { select: { ownerName: true } },
            barcodes: { select: { barcodeValue: true } },
            inventoryBalances: {
              where: { id: balanceId, lot: lotFilter, locationId: filter.locationId,
                location: { zoneId: filter.zoneId, zone: { warehouseId: filter.warehouseId } } },
              orderBy: { id: "asc" },
              include: { lot: true, location: { include: { zone: { include: { warehouse: true } } } } },
            },
            goodsReceiptItems: {
              where: { lot: lotFilter, goodsReceipt: { receivedAt: { not: null }, warehouseId: filter.warehouseId } },
              select: {
                acceptedQuantity: true, damagedQuantity: true, rejectedQuantity: true,
                lot: { select: { lotNumber: true, expiryDate: true } },
                putawayTasks: { where: { status: "COMPLETED" }, select: { quantity: true } },
              },
            },
          },
        });
        const rows = products
          .map((product) => {
            const classify = (lot: { expiryDate: Date | null } | null) =>
              expiryState(lot?.expiryDate ?? null, now, filter.warningDays, product.tracksExpiry);
            const lots = product.inventoryBalances.flatMap((b) => {
              // Warehouse, zone and bin are already constrained in the balance query.
              if (filter.batch && !b.lot?.lotNumber.includes(filter.batch)) return [];
              const expiryStatus = classify(b.lot);
              if (filter.expiryStatus && expiryStatus !== filter.expiryStatus) return [];
              return {
                balanceId: b.id, updatedAt: b.updatedAt,
                warehouseName: b.location.zone.warehouse.warehouseName,
                zoneName: b.location.zone.zoneName,
                locationId: b.locationId,
                locationCode: b.location.locationCode,
                locationType: b.location.locationType,
                warehouseId: b.location.zone.warehouseId,
                zoneId: b.location.zoneId,
                lotId: b.lotId,
                lotNumber: b.lot?.lotNumber ?? null,
                expiryDate: b.lot?.expiryDate?.toISOString().slice(0, 10) ?? null,
                expiryStatus,
                remainingDays: shelfDays(b.lot?.expiryDate ?? null, now),
                onHand: b.quantityOnHand,
                allocated: b.quantityAllocated,
                available:
                  !sellableLocation(b.location) || !expiryEligible(expiryStatus)
                    ? 0
                    : b.quantityOnHand - b.quantityAllocated,
              };
            });
            const sum = (field: "onHand" | "allocated" | "available") =>
              lots.reduce((n, l) => n + l[field], 0);
            const onHand = sum("onHand"),
              allocated = sum("allocated"),
              available = sum("available");
            const stageItems = product.goodsReceiptItems.filter(
              (i) =>
                (!filter.batch || i.lot?.lotNumber.includes(filter.batch)) &&
                (!filter.expiryStatus ||
                  classify(i.lot) === filter.expiryStatus),
            );
            // Staging has no storage location until putaway. Never attribute it to a chosen zone/bin.
            const awaitingPutaway =
              filter.zoneId || filter.locationId
                ? null
                : stageItems.reduce(
                    (n, i) =>
                      n +
                      i.acceptedQuantity -
                      i.putawayTasks.reduce((a, t) => a + t.quantity, 0),
                    0,
                  );
            const receivingDamaged =
              filter.zoneId || filter.locationId
                ? null
                : stageItems.reduce((n, i) => n + i.damagedQuantity, 0);
            return {
              productId: product.id,
              ownerId: product.ownerId,
              ownerName: product.owner.ownerName,
              barcodes: product.barcodes.map(b => b.barcodeValue),
              receivingRejected: filter.zoneId || filter.locationId ? null : stageItems.reduce((n,i) => n+i.rejectedQuantity,0),
              sku: product.sku,
              productName: product.productName,
              minStockLevel: product.minStockLevel,
              onHand,
              allocated,
              available,
              awaitingPutaway,
              receivingDamaged,
              stockStatus:
                available === 0
                  ? "OUT"
                  : available <= product.minStockLevel
                    ? "LOW"
                    : "IN_STOCK",
              lots,
            };
          })
          .filter(
            (r) =>
              (!(
                filter.locationId ||
                filter.zoneId ||
                filter.warehouseId ||
                lotFilter ||
                filter.expiryStatus
              ) ||
                r.lots.length > 0 ||
                (r.awaitingPutaway ?? 0) > 0 || !!r.receivingDamaged || !!r.receivingRejected) &&
              (!filter.stockStatus || r.stockStatus === filter.stockStatus),
          );
        rows.sort((a, b) => {
          const n =
            filter.sort === "available"
              ? a.available - b.available
              : filter.sort === "name"
                ? a.productName.localeCompare(b.productName)
                : a.sku.localeCompare(b.sku);
          return (
            (filter.direction === "asc" ? n : -n) || a.productId - b.productId
          );
        });
        const buckets = () => ({ EXPIRED: 0, NEAR: 0, NORMAL: 0, UNTRACKED: 0, MISSING: 0 });
        const byExpiry = buckets();
        const summary = {
          ...(monitorExpiry && { asOf: warehouseDate(now), warningDays: filter.warningDays, byExpiry }),
          products: rows.length,
          awaitingPutaway: filter.locationId || filter.zoneId ? null : rows.reduce((n,r)=>n+(r.awaitingPutaway ?? 0),0),
          receivingDamaged: filter.locationId || filter.zoneId ? null : rows.reduce((n,r)=>n+(r.receivingDamaged ?? 0),0),
          receivingRejected: filter.locationId || filter.zoneId ? null : rows.reduce((n,r)=>n+(r.receivingRejected ?? 0),0),
          onHand: rows.reduce((n, r) => n + r.onHand, 0),
          allocated: rows.reduce((n, r) => n + r.allocated, 0),
          available: rows.reduce((n, r) => n + r.available, 0),
          lowStock: rows.filter((r) => r.stockStatus === "LOW").length,
          outOfStock: rows.filter((r) => r.stockStatus === "OUT").length,
          expiredProducts: rows.filter((r) =>
            r.lots.some((l) => l.onHand > 0 && l.expiryStatus === "EXPIRED"),
          ).length,
          nearExpiryProducts: rows.filter((r) =>
            r.lots.some((l) => l.onHand > 0 && l.expiryStatus === "NEAR"),
          ).length,
        };
        const groups = new Map<number, { id: number; onHand: number; allocated: number; available: number; byExpiry?: ReturnType<typeof buckets> }>();
        if (groupBy || monitorExpiry) {
          for (const row of rows) {
            for (const balance of row.lots) {
              byExpiry[balance.expiryStatus] += balance.onHand;
              if (!groupBy) continue;
              const id = groupBy === "product" ? row.productId : groupBy === "seller" ? row.ownerId
                : groupBy === "warehouse" ? balance.warehouseId : balance.locationId;
              const group = groups.get(id) ?? { id, onHand: 0, allocated: 0, available: 0 };
              if (monitorExpiry) (group.byExpiry ??= buckets())[balance.expiryStatus] += balance.onHand;
              group.onHand += balance.onHand;
              group.allocated += balance.allocated;
              group.available += balance.available;
              groups.set(id, group);
            }
          }
        }
        return {
          rows: rows.slice(
            (filter.page - 1) * filter.pageSize,
            filter.page * filter.pageSize,
          ),
          total: rows.length,
          page: filter.page,
          pageSize: filter.pageSize,
          summary: groupBy ? { ...summary, groupBy, totalGroups: groups.size,
            groups: [...groups.values()].sort((a,b) => a.id-b.id)
              .slice((filter.page-1)*filter.pageSize, filter.page*filter.pageSize) } : summary,
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }
  inventoryLots(actor: Actor, raw: unknown, lotId?: number) {
    const q = parse(lotInput, raw);
    return this.db.$transaction(async tx => {
      const scope = await this.scope(tx, actor, "inventory.read");
      requireThat(!scope.assigned, "Permission denied", "FORBIDDEN", 403);
      if (scope.owners && q.ownerId) requireThat(scope.owners.includes(q.ownerId), "Forbidden", "FORBIDDEN", 403);
      const location = { id: q.locationId, zoneId: q.zoneId, zone: { warehouseId: q.warehouseId } };
      const where: Prisma.InventoryLotWhereInput = {
        id: lotId ?? q.lotId, productId: q.productId,
        product: { ownerId: q.ownerId ?? (scope.owners ? { in: scope.owners } : undefined),
          sku: q.sku, barcodes: q.barcode ? { some: { barcodeValue: q.barcode } } : undefined },
        lotNumber: { contains: q.batch },
        expiryDate: q.expiryFrom || q.expiryTo ? { gte: q.expiryFrom && validDate(q.expiryFrom) || undefined,
          lte: q.expiryTo && validDate(q.expiryTo) || undefined } : undefined,
        inventoryBalances: q.locationId || q.zoneId || q.warehouseId ? { some: { location } } : undefined,
      };
      const now = this.now();
      const today = validDate(warehouseDate(now));
      const cutoff = new Date(today.getTime() + q.warningDays * 86400000);
      if (q.expiryStatus) {
        const window = q.expiryStatus === "EXPIRED" ? { lte: today }
          : q.expiryStatus === "NEAR" ? { gt: today, lte: cutoff }
          : q.expiryStatus === "NORMAL" ? { gt: cutoff } : null;
        where.AND = [{ expiryDate: window, ...(!window && { product: { tracksExpiry: q.expiryStatus === "MISSING" } }) }];
      }
      const total = await tx.inventoryLot.count({ where });
      const records = await tx.inventoryLot.findMany({ where, skip: (q.page-1)*q.pageSize, take: q.pageSize, orderBy: { id: q.direction },
        include: { product: { select: { ownerId: true, sku: true, productName: true, tracksExpiry: true, barcodes: { select: { barcodeValue: true } } } },
          inventoryBalances: { where: { location }, include: { location: { include: { zone: { include: { warehouse: { select: { active: true } } } } } } } } } });
      const rows = records.map(({inventoryBalances, ...lot}) => {
        const expiryStatus = expiryState(lot.expiryDate, now, q.warningDays, lot.product.tracksExpiry);
        const onHand = inventoryBalances.reduce((n,b)=>n+b.quantityOnHand,0);
        const allocated = inventoryBalances.reduce((n,b)=>n+b.quantityAllocated,0);
        return { ...lot, expiryStatus, remainingDays: shelfDays(lot.expiryDate, now), onHand, allocated, available: expiryEligible(expiryStatus) ? inventoryBalances.reduce((n,b) =>
          sellableLocation(b.location) ? n + b.quantityOnHand - b.quantityAllocated : n, 0) : 0,
          locations: inventoryBalances };
      });
      return { total, page: q.page, pageSize: q.pageSize, rows };
    }, { isolationLevel: "RepeatableRead" });
  }
  movements(actor: Actor, raw: unknown = {}, movementId?: number) {
    const filter = parse(movementInput, raw);
    return this.db.$transaction(
      async (tx) => {
        const scope = await this.scope(tx, actor, "inventory.movements.read");
        requireThat(
          !scope.assigned,
          "Warehouse staff access is limited to assigned tasks",
          "FORBIDDEN",
          403,
        );
        if (scope.owners && filter.ownerId)
          requireThat(
            scope.owners.includes(filter.ownerId),
            "Seller owner is not authorized",
            "FORBIDDEN",
            403,
          );
        const where: Prisma.StockMovementWhereInput = {
          product: {
            ownerId:
              filter.ownerId ??
              (scope.owners ? { in: scope.owners } : undefined),
          },
          productId: filter.productId,
          lotId: filter.lotId,
          id: movementId, movementType: filter.movementType,
          createdAt: {
            gte: filter.from ? new Date(filter.from + "T00:00:00+07:00") : undefined,
            lt: filter.to ? new Date(Date.parse(filter.to + "T00:00:00+07:00") + 86400000) : undefined,
          },
        };
        if (filter.locationId || filter.warehouseId) {
          const location = { id: filter.locationId, zone: { warehouseId: filter.warehouseId } };
          where.OR = [{ fromLocation: location }, { toLocation: location }];
          if (!filter.locationId && (!filter.movementType || filter.movementType === "RECEIVING")) {
            const items = await tx.goodsReceiptItem.findMany({
              where: { goodsReceipt: { warehouseId: filter.warehouseId },
                product: { ownerId: filter.ownerId ?? (scope.owners ? { in: scope.owners } : undefined) },
                productId: filter.productId, lotId: filter.lotId },
              select: { id: true },
            });
            where.OR.push({ movementType: "RECEIVING", referenceType: "Goods_Receipt_Items",
              referenceId: { in: items.map(i => i.id) } });
          }
        }
        return {
          page: filter.page, pageSize: filter.pageSize,
          total: await tx.stockMovement.count({ where }),
          rows: await tx.stockMovement.findMany({
            where,
            include: { product: { select: { sku: true, productName: true, ownerId: true } }, lot: true,
              createdBy: scope.owners ? false : { select: { fullName: true } } },
            orderBy: [{ createdAt: filter.direction }, { id: filter.direction }],
            skip: (filter.page - 1) * filter.pageSize,
            take: filter.pageSize,
          }),
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }
}
