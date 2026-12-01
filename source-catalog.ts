import { setTimeout as delay } from "node:timers/promises";
import { connectionFetch, connectionFailure, type ConnectionAttempt, type ConnectionHttp } from "./source-diagnostics.js";
import { SourceRequestError, sourceThrownFailure } from "./source-errors.js";

export type SourceCatalogEntry = { id: string; display_name: string; eligible?: boolean; eligibility_reason?: string };

/** Retry only transient catalog failures, keeping each attempt in Check history. */
export async function loadSourceCatalog(token: string, signal: AbortSignal,
  onAttempt?: (attempt: ConnectionAttempt) => void): Promise<SourceCatalogEntry[]> {
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    const startedAt = new Date().toISOString(), started = performance.now();
    const http: ConnectionHttp[] = [];
    const timeout = AbortSignal.timeout(20000);
    const requestSignal = AbortSignal.any([signal, timeout]);
    const report = (cause?: unknown) => {
      const failure = cause === undefined ? null : sourceThrownFailure(cause);
      onAttempt?.({ source: "shared", attempt, startedAt, elapsedMs: Math.round(performance.now() - started), stage: "catalog",
        outcome: signal.aborted ? "cancelled" : timeout.aborted ? "timed_out" : failure ? "failed" : "connected", http,
        rateLimited: failure?.rateLimited ?? false, retryable: !signal.aborted && (failure?.retryable ?? false),
        ...(failure?.status ? { status: failure.status } : {}), ...(failure ? { failure: connectionFailure(failure) } : {}),
      });
    };
    try {
      const response = await connectionFetch(() => "catalog", event => http.push(event))("https://api.anthropic.com/v1/mcp_servers?limit=1000", {
        headers: { Authorization: `Bearer ${token}`, "anthropic-version": "2023-06-01", "anthropic-beta": "mcp-servers-2025-12-04" },
        signal: requestSignal, redirect: "error",
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new SourceRequestError("Connector catalog request failed.", response.status);
      }
      const data = await response.json() as { data?: SourceCatalogEntry[] };
      requestSignal.throwIfAborted();
      if (!Array.isArray(data.data)) throw new Error("The connector catalog returned an unrecognized format.");
      report();
      return data.data;
    } catch (cause) {
      const failure = sourceThrownFailure(timeout.aborted && !signal.aborted ? new Error("Connector catalog request timed out.") : cause);
      report(failure);
      if (signal.aborted || attempt >= 3 || !failure.retryable) throw failure;
      await delay(1000 * 2 ** (attempt - 1), undefined, { signal });
    }
  }
}
