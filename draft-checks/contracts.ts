import { z } from "zod";

const name = z.string().trim().min(1).max(200);
export const draftConfigSchema = z.object({
  skill: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  providerId: name, model: name,
  references: z.array(z.string().regex(/^references\/[a-zA-Z0-9_-]{1,100}\.md$/)).max(4).default([]),
  feedbackLanguage: z.string().trim().min(1).max(60).default("English"),
  guidance: z.string().trim().max(1200).default(""),
  checks: z.array(z.enum(["signoff", "long-dash", "long-sentence", "formatting"])).max(4).default([]),
}).strict();
export type DraftConfig = z.infer<typeof draftConfigSchema>;
export function parseDraftConfig(value: string) {
  return value.trim() ? draftConfigSchema.parse(JSON.parse(value)) : null;
}

export const draftQuerySchema = z.object({
  threadId: name, turnId: name, messageId: z.string().min(1).max(1024), index: z.number().int().min(0),
}).strict();
export type DraftQuery = z.infer<typeof draftQuerySchema>;

const feedback = z.array(z.string().trim().min(1).max(360)).max(3);
export const MAX_DRAFT_LENGTH = 8000;
const revision = z.string().min(1).max(MAX_DRAFT_LENGTH);
export const reviewSchema = z.object({
  drafts: z.array(z.object({
    index: z.number().int().nonnegative(), issues: feedback,
    // Keep valid feedback and the other drafts if a revision is malformed.
    rewrite: revision.nullish().catch(null),
  }).strict()).min(1).max(6),
}).strict();
export const draftResultSchema = z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(["checking", "complete", "unavailable"]),
  skill: z.enum(["read", "missing", "unknown"]),
  warnings: z.array(z.string().max(240)).max(8),
  issues: feedback,
  rewrite: revision.optional(),
  model: name,
}).strict();
export type DraftResult = z.infer<typeof draftResultSchema>;

// Markdown renderers may include the newline immediately before the closing
// fence. Never normalize the actual clipboard payload.
export function comparableText(text: string) {
  return text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
}
