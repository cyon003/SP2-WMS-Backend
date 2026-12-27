import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { AuthorizationError } from "../services/auth/auth.errors.js";
import { InvalidInboundRequestTransitionError, ReceivingConflictError, ReceivingNotFoundError } from "../services/receiving.errors.js";

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof SyntaxError && "status" in error && error.status === 400) return res.status(400).json({ error: { message: "Invalid request data." } });
  if (error instanceof ZodError) return res.status(400).json({ error: { message: "Invalid request data." } });
  if (error instanceof AuthorizationError) return res.status(403).json({ error: { message: error.message } });
  if (error instanceof ReceivingNotFoundError) return res.status(404).json({ error: { message: "Requested receiving record was not found." } });
  if (error instanceof ReceivingConflictError || error instanceof InvalidInboundRequestTransitionError) return res.status(409).json({ error: { message: error.message } });
  if (typeof error === "object" && error !== null && "code" in error && (error.code === "P2002" || error.code === "P2003")) return res.status(409).json({ error: { message: "The request conflicts with an existing record or relationship." } });
  res.status(500).json({ error: { message: "The request could not be completed." } });
};
