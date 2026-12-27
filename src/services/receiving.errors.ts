export class ReceivingNotFoundError extends Error {
  constructor(entity: string, id: number) {
    super(`${entity} ${id} was not found`);
    this.name = "ReceivingNotFoundError";
  }
}

export class InvalidInboundRequestTransitionError extends Error {
  constructor(from: string, to: string) {
    super(`Inbound request cannot transition from ${from} to ${to}`);
    this.name = "InvalidInboundRequestTransitionError";
  }
}

export class ReceivingConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReceivingConflictError";
  }
}
