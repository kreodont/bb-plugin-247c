import { z } from "zod";

export const FORWARD_FORM = "forward-source-update";
const messageRef = z.string().regex(/^m[1-9]\d{0,3}$/);
const target = z.object({ id: z.string().min(1).max(120), revision: z.number().int().nonnegative() }).strict();
export const forwardSelection = z.object({
  updateId: z.uuid(),
  inspect: messageRef.optional(),
  messages: z.array(messageRef).min(1).max(8).optional(),
  offset: z.number().int().min(0).default(0),
  suggestedTicket: z.string().trim().min(1).max(512).optional(),
  askUser: z.boolean().default(false),
}).strict();
export type ForwardSelection = z.infer<typeof forwardSelection>;

// Host-generated provenance. Source analysts cannot supply these fields.
export const forwardedFromSchema = z.object({
  updateId: z.uuid(), taskId: z.string(), messages: z.array(messageRef).min(1).max(8),
  authorization: z.enum(["matched", "confirmed"]),
}).strict();
export const forwardChoice = target;
export const forwardForm = z.object({
  updateId: z.uuid(), origin: z.string(), suggestedId: z.string().nullable(),
  reason: z.enum(["automatic-off", "check", "uncertain", "cancelled"]),
  messages: z.array(z.object({
    ref: messageRef, source: z.string(), occurredAt: z.string(), excerpt: z.string(), truncated: z.boolean(), url: z.string().nullable(),
  })).min(1).max(8),
});
export const forwardQuotes = {
  input: z.object({ updateId: z.uuid(), ref: messageRef, offset: z.number().int().min(0) }).strict(),
  output: z.object({ quotes: z.array(z.string()).max(8), nextOffset: z.number().int().nullable() }),
};
export const forwardTargets = {
  input: z.object({ origin: z.string().min(1).max(120), query: z.string().max(200),
    suggestedId: z.string().nullable(), offset: z.number().int().min(0) }).strict(),
  output: z.object({ items: z.array(target.extend({ title: z.string(), detail: z.string().optional(), status: z.enum(["open", "waiting"]) })),
    nextOffset: z.number().int().nullable() }),
};
