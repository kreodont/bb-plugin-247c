import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const sourceSchema = z
  .object({
    kind: z.enum(["workspace", "host", "thread-storage"]),
    threadId: z.string().nullable(),
    environmentId: z.string().nullable(),
    projectId: z.string().nullable(),
    experimental_hostId: z.string().optional(),
  })
  .strict();

export const fileSchema = z
  .object({ path: z.string().min(1), source: sourceSchema })
  .strict();

const reviewThread = z.string().regex(/^thr_[a-zA-Z0-9_-]+$/).max(128);
const patchReport = z.object({
  path: z.string(),
  relativePath: z.string(),
  files: z.array(z.object({ path: z.string(), oldPath: z.string().optional(), startLine: z.number().int().positive() })),
});
export type PatchReport = z.infer<typeof patchReport>;

export const editorRpcContract = defineRpcContract({
  editorWorkerPatches: {
    input: z.object({ threadId: reviewThread }).strict(),
    output: z.array(patchReport),
  },
  editorOpenReview: {
    input: z.object({
      path: z.string().min(1).max(16_384),
      threadId: reviewThread,
      line: z.number().int().min(1).max(100_000).nullable(),
    }).strict(),
    output: z.object({ opened: z.boolean() }),
  },
  editorAssets: {
    input: z.null(),
    output: z.object({ baseUrl: z.string(), expiresAtMs: z.number() }),
  },
  editorFullFile: {
    input: fileSchema.extend({
      line: z.number().int().min(1).max(100_000),
      section: z.string().max(8 * 1024 * 1024),
    }),
    output: z.object({ before: z.string().optional(), after: z.string().optional() }).nullable(),
  },
  editorRead: {
    input: fileSchema.extend({ comparisonPath: z.string().min(1).max(4096).optional() }),
    output: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("text"),
        content: z.string(),
        sha256: z.string(),
        absolutePath: z.string(),
        relativePath: z.string(),
      }),
      z.object({ kind: z.literal("unsupported"), reason: z.string() }),
    ]),
  },
  editorTree: {
    input: z.object({ source: sourceSchema, path: z.string().min(1).optional() }).strict(),
    output: z.object({
      root: z.string(),
      entries: z.array(
        z.object({
          path: z.string(),
          kind: z.enum(["file", "directory"]),
        }),
      ),
      truncated: z.boolean(),
    }),
  },
  editorReveal: { input: fileSchema, output: z.object({ opened: z.literal(true) }) },
  editorWrite: {
    input: fileSchema.extend({
      content: z.string(),
      expectedSha256: z.string().nullable(),
    }),
    output: z.discriminatedUnion("outcome", [
      z.object({ outcome: z.literal("written"), sha256: z.string() }),
      z.object({
        outcome: z.literal("conflict"),
        currentSha256: z.string().nullable(),
      }),
    ]),
  },
});
