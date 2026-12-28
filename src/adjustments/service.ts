import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Prisma, ApprovalRequest } from "../generated/prisma/client.js";
import { Stage3Service, type Actor } from "../stage3/service.js";
import { parse, requireThat } from "../stage3/validation.js";
import { create, decision, edit, filters, snapshot } from "./validation.js";

type Tx = Prisma.TransactionClient;
type Snapshot = z.infer<typeof snapshot>;
const roles = ["ADMIN", "SUPERVISOR"];
const requestType = "STOCK_ADJUSTMENT";
const table = "approval_requests";
const revisions = ["ADJUSTMENT_REQUESTED", "ADJUSTMENT_EDITED"];
const decisions = ["ADJUSTMENT_APPROVED", "ADJUSTMENT_REJECTED", "ADJUSTMENT_CANCELLED"];

async function events(tx: Tx, ids: number[]) {
  return tx.auditLog.findMany({
    where: { tableName: table, recordId: { in: ids }, actionType: { in: [...revisions, ...decisions] } },
    select: { id: true, recordId: true, userId: true, actionType: true, createdAt: true, newValues: true },
    orderBy: { id: "asc" },
  });
}

function describe(row: ApprovalRequest, history: Awaited<ReturnType<typeof events>>) {
  const changes = history.filter(e => revisions.includes(e.actionType));
  const last = changes.at(-1);
  const data = snapshot.safeParse(last?.newValues);
  requireThat(last && data.success && changes[0]?.actionType === revisions[0] &&
    changes.slice(1).every(e => e.actionType === revisions[1]) &&
    changes.every(e => e.userId === row.requestedById) &&
    data.data.balanceId === row.referenceId && data.data.reason === row.reason &&
    (row.status === "PENDING" ? history.length === changes.length :
      history.length === changes.length + 1 && history.at(-1)?.actionType === "ADJUSTMENT_" + row.status),
    "Inconsistent adjustment history", "HISTORY_CONFLICT");
  return {
    id: row.id, status: row.status, requestedById: row.requestedById, requestedAt: row.requestedAt,
    reviewedById: row.approvedById, reviewedAt: row.approvedAt, revision: last.id,
    adjustment: data.data, decision: row.status === "PENDING" ? null : history.at(-1)?.newValues,
  };
}

async function detail(tx: Tx, id: number) {
  const row = await tx.approvalRequest.findFirst({ where: { id, requestType } });
  requireThat(row, "Adjustment not found", "NOT_FOUND", 404);
  const history = await events(tx, [id]);
  return { ...describe(row, history), history };
}

export class AdjustmentService extends Stage3Service {
  async read(actor: Actor, raw: unknown, id?: number) {
    const q = parse(filters, raw);
    return this.db.$transaction(async tx => {
      await this.scope(tx, actor, "adjustments.read");
      await this.authorize(tx, actor, roles);
      if (id) return detail(tx, id);
      const where: Prisma.ApprovalRequestWhereInput = {
        requestType, status: q.status, referenceId: q.balanceId, requestedById: q.requestedById,
        reason: q.search ? { contains: q.search, mode: "insensitive" } : undefined,
      };
      const total = await tx.approvalRequest.count({ where });
      const page = await tx.approvalRequest.findMany({
        where, orderBy: [{ [q.sort]: q.direction }, { id: q.direction }],
        skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      });
      const history = await events(tx, page.map(r => r.id));
      const byRequest = new Map<number, typeof history>();
      for (const event of history) {
        const entries = byRequest.get(event.recordId);
        if (entries) entries.push(event);
        else byRequest.set(event.recordId, [event]);
      }
      return { total, page: q.page, pageSize: q.pageSize,
        rows: page.map(row => describe(row, byRequest.get(row.id) ?? [])) };
    }, { isolationLevel: "RepeatableRead" });
  }

  private async capture(tx: Tx, input: z.infer<typeof create>): Promise<Snapshot> {
    const b = await tx.inventoryBalance.findUnique({
      where: { id: input.balanceId },
      include: { product: true, location: { include: { zone: true } }, lot: true },
    });
    requireThat(b, "Balance not found", "NOT_FOUND", 404);
    const data = parse(snapshot, {
      ...input, productId: b.productId, ownerId: b.product.ownerId, sku: b.product.sku,
      warehouseId: b.location.zone.warehouseId, zoneId: b.location.zoneId,
      locationId: b.locationId, locationCode: b.location.locationCode, lotId: b.lotId,
      lotNumber: b.lot?.lotNumber ?? null, expiryDate: b.lot?.expiryDate?.toISOString().slice(0,10) ?? null,
      onHand: b.quantityOnHand,
    });
    await this.validateCorrection(tx, data);
    if (input.direction === "OUT")
      requireThat(input.quantity <= b.quantityOnHand - b.quantityAllocated,
        "Insufficient unallocated stock", "INSUFFICIENT_STOCK");
    else requireThat(input.quantity <= 2147483647 - b.quantityOnHand, "Balance exceeds integer limit");
    return data;
  }

  request(actor: Actor, key: string, raw: unknown) {
    const input = parse(create, raw);
    return this.command(actor, roles, "adjustments.request", key, input, async tx => {
      const data = await this.capture(tx, input);
      const target = { requestType, referenceId: input.balanceId };
      requireThat(!await tx.approvalRequest.findFirst({ where: { ...target, status: "PENDING" } }),
        "This balance already has a pending adjustment");
      const row = await tx.approvalRequest.create({ data: {
        ...target, requestedById: actor.userId, requestedAt: this.now(), reason: data.reason,
      } });
      await this.audit(tx, actor, revisions[0], table, row.id, data);
      return describe(row, await events(tx, [row.id]));
    });
  }

  edit(actor: Actor, key: string, id: number, raw: unknown) {
    const { revision, ...patch } = parse(edit, raw);
    return this.command(actor, roles, "adjustments.request", key, { id, revision, patch }, async tx => {
      const row = await detail(tx, id);
      requireThat(row.requestedById === actor.userId, "Only the requester can edit", "FORBIDDEN", 403);
      requireThat(row.status === "PENDING" && row.revision === revision, "Closed or stale adjustment");
      const data = await this.capture(tx, { ...row.adjustment, ...patch });
      const updated = await tx.approvalRequest.update({ where: { id }, data: { reason: data.reason } });
      await this.audit(tx, actor, revisions[1], table, id, data);
      return describe(updated, await events(tx, [id]));
    });
  }

  decide(actor: Actor, key: string, id: number, action: "approve" | "reject" | "cancel", raw: unknown) {
    const input = parse(decision, raw);
    const cancel = action === "cancel";
    const permission = cancel ? "adjustments.request" : "adjustments." + action;
    return this.command(actor, roles, permission, key, { id, action, input }, async tx => {
      const row = await detail(tx, id);
      requireThat(row.status === "PENDING" && row.revision === input.revision, "Closed or stale adjustment");
      requireThat((row.requestedById === actor.userId) === cancel,
        cancel ? "Only the requester can cancel" : "Independent reviewer required", "FORBIDDEN", 403);
      const status = cancel ? "CANCELLED" : action === "approve" ? "APPROVED" : "REJECTED";
      const change = await tx.approvalRequest.updateMany({
        where: { id, requestType, status: "PENDING" },
        data: { status, ...(!cancel && { approvedById: actor.userId, approvedAt: this.now() }) },
      });
      requireThat(change.count === 1, "Already processed");
      let movementId: number | undefined;
      if (action === "approve") {
        const current = await this.capture(tx, row.adjustment);
        requireThat(isDeepStrictEqual(current, row.adjustment),
          "Balance or master data changed. Refresh the request before review.", "STALE_BALANCE");
        const { movement } = await this.applyCorrection(tx, actor, current, id);
        movementId = movement.id;
      }
      await this.audit(tx, actor, "ADJUSTMENT_" + status, table, id, { ...input, movementId });
      return detail(tx, id);
    });
  }
}
