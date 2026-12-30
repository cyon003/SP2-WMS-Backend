import type { Prisma } from "../generated/prisma/client.js";
import { DamageReportStatus, StockReturnStatus } from "../generated/prisma/enums.js";
import { Stage3Service, type Actor } from "../stage3/service.js";
import { parse, requireThat } from "../stage3/validation.js";
import {
  damageCreateSchema,
  damageDecisionSchema,
  damageFilterSchema,
  returnCreateSchema,
  returnDecisionSchema,
  returnFilterSchema,
} from "./validation.js";

type Tx = Prisma.TransactionClient;

const office = ["ADMIN", "SUPERVISOR", "OFFICE_STAFF", "WAREHOUSE_STAFF"];
const reviewer = ["ADMIN", "SUPERVISOR"];

export class DamageReturnService extends Stage3Service {
  private async ownerScope(tx: Tx, actor: Actor, permission: string) {
    const scope = await this.scope(tx, actor, permission);
    return scope.owners;
  }

  async listDamage(actor: Actor, raw: unknown) {
    const filter = parse(damageFilterSchema, raw);
    return this.db.$transaction(async (tx) => {
      const owners = await this.ownerScope(tx, actor, "damages.read");
      const where: Prisma.DamageReportWhereInput = {
        ...(owners ? { ownerId: { in: owners } } : {}),
        ...(filter.ownerId ? { ownerId: filter.ownerId } : {}),
        ...(filter.balanceId ? { balanceId: filter.balanceId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
      };
      if (owners && filter.ownerId) {
        requireThat(owners.includes(filter.ownerId), "Seller is outside the authorized owner scope", "FORBIDDEN", 403);
      }
      const [total, rows] = await Promise.all([
        tx.damageReport.count({ where }),
        tx.damageReport.findMany({
          where,
          include: {
            balance: { include: { product: true, location: { include: { zone: true } }, lot: true } },
          },
          orderBy: [{ reportedAt: "desc" }, { id: "desc" }],
          skip: (filter.page - 1) * filter.pageSize,
          take: filter.pageSize,
        }),
      ]);
      return { total, page: filter.page, pageSize: filter.pageSize, rows };
    });
  }

  createDamage(actor: Actor, key: string, raw: unknown) {
    const input = parse(damageCreateSchema, raw);
    return this.command(actor, office, "damages.request", key, input, async (tx) => {
      const balance = await tx.inventoryBalance.findUnique({
        where: { id: input.balanceId },
        include: {
          product: { include: { owner: true } },
          location: { include: { zone: true } },
          lot: true,
        },
      });
      requireThat(balance?.product.owner.active, "Active seller and balance required", "VALIDATION", 422);
      requireThat(
        input.source === "AVAILABLE"
          ? input.quantity <= balance.quantityOnHand - balance.quantityAllocated
          : input.quantity <= balance.quantityAllocated,
        "Quantity exceeds the selected stock category",
        "INSUFFICIENT_STOCK",
        409,
      );

      const row = await tx.damageReport.create({
        data: {
          ownerId: balance.product.ownerId,
          balanceId: balance.id,
          source: input.source,
          quantity: input.quantity,
          reason: input.reason,
          reportedById: actor.userId,
        },
      });
      await this.audit(tx, actor, "DAMAGE_REPORT_CREATED", "damage_reports", row.id, input);
      return row;
    });
  }

  confirmDamage(actor: Actor, key: string, id: number, raw: unknown) {
    const input = parse(damageDecisionSchema, raw);
    return this.command(actor, reviewer, "damages.approve", key, { id, input }, async (tx) => {
      const row = await tx.damageReport.findUnique({
        where: { id },
        include: { balance: true },
      });
      requireThat(row, "Damage report not found", "NOT_FOUND", 404);
      requireThat(row.status === DamageReportStatus.PENDING, "Damage report is already closed");
      requireThat(row.reportedById !== actor.userId, "The reporter cannot review their own damage", "FORBIDDEN", 403);
      requireThat(row.balance.quantityOnHand >= row.quantity, "Stock changed since the damage report", "STALE_STOCK");
      // AVAILABLE damage removes only sellable stock; RESERVED damage removes the
      // same quantity from both the reservation and physical on-hand balance.
      if (row.source === "RESERVED") {
        requireThat(row.balance.quantityAllocated >= row.quantity, "Insufficient reserved stock", "INSUFFICIENT_STOCK");
        await tx.inventoryBalance.update({
          where: { id: row.balanceId },
          data: {
            quantityOnHand: { decrement: row.quantity },
            quantityAllocated: { decrement: row.quantity },
          },
        });
      } else {
        await tx.inventoryBalance.update({
          where: { id: row.balanceId },
          data: { quantityOnHand: { decrement: row.quantity } },
        });
      }
      await tx.stockMovement.create({
        data: {
          productId: row.balance.productId,
          lotId: row.balance.lotId,
          quantity: row.quantity,
          movementType: "DAMAGE_OUT",
          fromLocationId: row.balance.locationId,
          referenceType: "damage_reports",
          referenceId: row.id,
          createdById: actor.userId,
          reason: row.reason,
        },
      });
      const updated = await tx.damageReport.update({
        where: { id: row.id },
        data: { status: DamageReportStatus.CONFIRMED, reviewedById: actor.userId, reviewedAt: this.now(), remarks: input.remarks },
      });
      await this.audit(tx, actor, "DAMAGE_REPORT_CONFIRMED", "damage_reports", row.id, input);
      return updated;
    });
  }

  rejectDamage(actor: Actor, key: string, id: number, raw: unknown) {
    const input = parse(damageDecisionSchema, raw);
    requireThat(input.remarks, "A rejection reason is required", "VALIDATION", 422);
    return this.command(actor, reviewer, "damages.reject", key, { id, input }, async (tx) => {
      const row = await tx.damageReport.findUnique({ where: { id } });
      requireThat(row, "Damage report not found", "NOT_FOUND", 404);
      requireThat(row.status === DamageReportStatus.PENDING, "Damage report is already closed");
      requireThat(row.reportedById !== actor.userId, "The reporter cannot review their own damage", "FORBIDDEN", 403);
      const updated = await tx.damageReport.update({
        where: { id },
        data: { status: DamageReportStatus.REJECTED, reviewedById: actor.userId, reviewedAt: this.now(), remarks: input.remarks },
      });
      await this.audit(tx, actor, "DAMAGE_REPORT_REJECTED", "damage_reports", id, input);
      return updated;
    });
  }

  cancelDamage(actor: Actor, key: string, id: number, raw: unknown) {
    const input = parse(damageDecisionSchema, raw);
    return this.command(actor, office, "damages.request", key, { id, input }, async (tx) => {
      const row = await tx.damageReport.findUnique({ where: { id } });
      requireThat(row, "Damage report not found", "NOT_FOUND", 404);
      requireThat(row.reportedById === actor.userId, "Only the reporter can cancel", "FORBIDDEN", 403);
      requireThat(row.status === DamageReportStatus.PENDING, "Damage report is already closed");
      const updated = await tx.damageReport.update({
        where: { id },
        data: { status: DamageReportStatus.CANCELLED, remarks: input.remarks },
      });
      await this.audit(tx, actor, "DAMAGE_REPORT_CANCELLED", "damage_reports", id, input);
      return updated;
    });
  }

  async listReturns(actor: Actor, raw: unknown) {
    const filter = parse(returnFilterSchema, raw);
    return this.db.$transaction(async (tx) => {
      const owners = await this.ownerScope(tx, actor, "returns.read");
      const where: Prisma.StockReturnWhereInput = {
        ...(owners ? { ownerId: { in: owners } } : {}),
        ...(filter.ownerId ? { ownerId: filter.ownerId } : {}),
        ...(filter.warehouseId ? { warehouseId: filter.warehouseId } : {}),
        ...(filter.orderId ? { orderId: filter.orderId } : {}),
        ...(filter.productId ? { productId: filter.productId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
      };
      if (owners && filter.ownerId) {
        requireThat(owners.includes(filter.ownerId), "Seller is outside the authorized owner scope", "FORBIDDEN", 403);
      }
      const [total, rows] = await Promise.all([
        tx.stockReturn.count({ where }),
        tx.stockReturn.findMany({
          where,
          include: { product: true, lot: true, warehouse: true, location: true, order: true },
          orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
          skip: (filter.page - 1) * filter.pageSize,
          take: filter.pageSize,
        }),
      ]);
      return { total, page: filter.page, pageSize: filter.pageSize, rows };
    });
  }

  createReturn(actor: Actor, key: string, raw: unknown) {
    const input = parse(returnCreateSchema, raw);
    return this.command(actor, [...office, "SELLER"], "returns.request", key, input, async (tx) => {
      const [owner, warehouse, product] = await Promise.all([
        tx.productOwner.findFirst({ where: { id: input.ownerId, active: true } }),
        tx.warehouse.findFirst({ where: { id: input.warehouseId, active: true } }),
        tx.product.findFirst({ where: { id: input.productId, ownerId: input.ownerId, active: true } }),
      ]);
      requireThat(owner && warehouse && product, "Active owner, warehouse, and product are required", "VALIDATION", 422);
      if (input.orderId) {
        const order = await tx.order.findFirst({ where: { id: input.orderId, ownerId: input.ownerId } });
        requireThat(order, "Order does not belong to this seller", "NOT_FOUND", 404);
      }
      if (input.locationId) {
        const location = await tx.storageLocation.findUnique({ where: { id: input.locationId }, include: { zone: true } });
        requireThat(location?.active && location.zone.warehouseId === input.warehouseId, "Location must belong to the return warehouse", "VALIDATION", 422);
      }
      if (input.lotId) {
        const lot = await tx.inventoryLot.findUnique({ where: { id: input.lotId } });
        requireThat(lot?.productId === input.productId, "Lot does not belong to the return product", "VALIDATION", 422);
      }
      requireThat(!product.tracksLot || !!input.lotId, "Tracked product requires a lot", "VALIDATION", 422);
      const row = await tx.stockReturn.create({
        data: {
          ownerId: input.ownerId,
          warehouseId: input.warehouseId,
          locationId: input.locationId,
          orderId: input.orderId,
          productId: input.productId,
          lotId: input.lotId,
          quantity: input.quantity,
          reason: input.reason,
          requestedById: actor.userId,
        },
      });
      await this.audit(tx, actor, "STOCK_RETURN_REQUESTED", "stock_returns", row.id, input);
      return row;
    });
  }

  decideReturn(actor: Actor, key: string, id: number, action: "approve" | "reject" | "cancel", raw: unknown) {
    const input = parse(returnDecisionSchema, raw);
    if (action === "reject") requireThat(input.remarks, "A rejection reason is required", "VALIDATION", 422);
    const allowed = action === "cancel" ? [...office, "SELLER"] : reviewer;
    const operation = action === "cancel" ? "returns.request" : `returns.${action}`;
    return this.command(actor, allowed, operation, key, { id, action, input }, async (tx) => {
      const row = await tx.stockReturn.findUnique({ where: { id } });
      requireThat(row, "Return not found", "NOT_FOUND", 404);
      requireThat(row.status === StockReturnStatus.PENDING, "Return is already closed");
      if (action === "cancel") {
        requireThat(row.requestedById === actor.userId, "Only the requester can cancel", "FORBIDDEN", 403);
      }
      const status = action === "approve"
        ? StockReturnStatus.APPROVED
        : action === "reject"
          ? StockReturnStatus.REJECTED
          : StockReturnStatus.CANCELLED;
      const updated = await tx.stockReturn.update({
        where: { id },
        data: {
          status,
          ...(action !== "cancel" ? { reviewedById: actor.userId, reviewedAt: this.now() } : {}),
          remarks: input.remarks,
        },
      });
      await this.audit(tx, actor, `STOCK_RETURN_${status}`, "stock_returns", id, input);
      return updated;
    });
  }

  receiveReturn(actor: Actor, key: string, id: number, raw: unknown) {
    const input = parse(returnDecisionSchema, raw);
    return this.command(actor, ["ADMIN", "SUPERVISOR", "WAREHOUSE_STAFF"], "returns.receive", key, { id, input }, async (tx) => {
      const row = await tx.stockReturn.findUnique({ where: { id } });
      requireThat(row, "Return not found", "NOT_FOUND", 404);
      requireThat(row.status === StockReturnStatus.APPROVED, "The return must be approved before receiving");
      const locationId = input.locationId ?? row.locationId;
      requireThat(locationId, "A receiving location is required", "VALIDATION", 422);
      const location = await tx.storageLocation.findUnique({ where: { id: locationId }, include: { zone: true } });
      requireThat(location?.active && location.zone.warehouseId === row.warehouseId, "Location must belong to the return warehouse", "VALIDATION", 422);
      if (row.lotId) {
        const lot = await tx.inventoryLot.findUnique({ where: { id: row.lotId } });
        requireThat(lot?.productId === row.productId, "Lot does not belong to the return product", "VALIDATION", 422);
      }
      // Receiving a return increases stock only after approval and creates a
      // normal inventory movement so later reports can explain the quantity change.
      let balance = await tx.inventoryBalance.findFirst({
        where: { productId: row.productId, locationId, lotId: row.lotId },
      });
      if (balance) {
        balance = await tx.inventoryBalance.update({
          where: { id: balance.id },
          data: { quantityOnHand: { increment: row.quantity } },
        });
      } else {
        balance = await tx.inventoryBalance.create({
          data: { productId: row.productId, locationId, lotId: row.lotId, quantityOnHand: row.quantity },
        });
      }
      await tx.stockMovement.create({
        data: {
          productId: row.productId,
          lotId: row.lotId,
          quantity: row.quantity,
          movementType: "RETURN_IN",
          toLocationId: locationId,
          referenceType: "stock_returns",
          referenceId: row.id,
          createdById: actor.userId,
          reason: row.reason,
        },
      });
      const updated = await tx.stockReturn.update({
        where: { id },
        data: { status: StockReturnStatus.RECEIVED, locationId, receivedById: actor.userId, receivedAt: this.now(), remarks: input.remarks },
      });
      await this.audit(tx, actor, "STOCK_RETURN_RECEIVED", "stock_returns", row.id, { input, balanceId: balance.id });
      return updated;
    });
  }
}
