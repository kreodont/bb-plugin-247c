import { setTimeout as delay } from "node:timers/promises";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SourceRequestError, sourceThrownFailure } from "./source-errors.js";
import { connectionFailure, type ConnectionHttp, type HandshakeAttempt } from "./source-diagnostics.js";

const MAX_SETUP_ATTEMPTS = 4;

function setupFailure(cause: unknown): SourceRequestError {
  const failure = sourceThrownFailure(cause);
  // Keep the upstream status from a gateway response. The MCP client can also
  // put the HTTP status only in code, including when the response body is empty.
  const code = cause instanceof StreamableHTTPError ? cause.code : undefined;
  if (!failure.status && code !== undefined && code >= 400 && code <= 599) {
    return new SourceRequestError(failure.message, code);
  }
  return failure;
}

type Handshake = {
  connect(signal: AbortSignal): Promise<void>;
  listTools(signal: AbortSignal): Promise<readonly string[]>;
  close(): Promise<void>;
  http?: ConnectionHttp[];
  stopDiagnostics?(): void;
};

/** Retry setup on a fresh transport. Never retry permanent access failures or
 * reuse a half-initialized MCP session. Setup has its own budget, separate from reads.
 */
export async function establishSourceConnection<T extends Handshake>(create: () => T, required: readonly string[], parent: AbortSignal,
  options: { budgetMs?: number; retryDelayMs?: number; onAttempt?: (attempt: HandshakeAttempt) => void } = {}): Promise<T> {
  const budgetMs = options.budgetMs ?? 45000;
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), budgetMs); timer.unref?.();
  const signal = AbortSignal.any([parent, deadline.signal]);
  let stage: HandshakeAttempt["stage"] = "initialization";
  try {
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted();
      const session = create();
      const startedAt = new Date().toISOString(), start = performance.now();
      const report = (result: Pick<HandshakeAttempt, "outcome" | "retryable" | "rateLimited" | "status" | "failure">) => {
        session.stopDiagnostics?.();
        options.onAttempt?.({ attempt, startedAt, elapsedMs: Math.round(performance.now() - start), stage, http: (session.http ?? []).map(h => ({ ...h })), ...result });
      };
      try {
        stage = "initialization";
        await session.connect(signal);
        signal.throwIfAborted();
        stage = "tool discovery";
        const tools = await session.listTools(signal);
        signal.throwIfAborted();
        if (!required.every(name => tools.includes(name))) throw new Error("The source tool set changed; the collector needs updating.");
        report({ outcome: "connected", retryable: false, rateLimited: false });
        return session;
      } catch (cause) {
        const failure = setupFailure(cause);
        report({ outcome: parent.aborted ? "cancelled" : deadline.signal.aborted ? "timed_out" : "failed", failure: deadline.signal.aborted ? "request_timeout" : connectionFailure(failure), retryable: failure.retryable, rateLimited: failure.rateLimited, ...(failure.status ? { status: failure.status } : {}) });
        await session.close().catch(() => {});
        if (signal.aborted || attempt >= MAX_SETUP_ATTEMPTS || !failure.retryable) {
          throw new Error(`Source connection failed during ${stage} after ${attempt} attempt${attempt === 1 ? "" : "s"}: ${failure.message}. No source data was read.`);
        }
        const backoffMs = (failure.rateLimited ? 5000 : 1000) * 2 ** (attempt - 1);
        const retryAfter = session.http?.find(h => h.stage === stage && h.status === failure.status && h.retryAfterSeconds !== undefined);
        // The shared deadline cancels long waits. Bound the timer even for oversized Retry-After values.
        const waitMs = Math.min(budgetMs, Math.max(backoffMs, (retryAfter?.retryAfterSeconds ?? 0) * 1000));
        await delay(options.retryDelayMs ?? waitMs, undefined, { signal });
      }
    }
  } catch (cause) {
    if (parent.aborted) throw new Error(`Source connection stopped during ${stage}: the check was stopped before source reads began.`);
    if (deadline.signal.aborted) throw new Error(`Source connection setup timed out after ${budgetMs / 1000} seconds during ${stage}. No source data was read.`);
    throw cause;
  } finally { clearTimeout(timer); }
}
