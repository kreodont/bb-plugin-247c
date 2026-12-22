import { setTimeout as delay } from "node:timers/promises";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, expect, it, vi } from "vitest";
import { establishSourceConnection } from "./source-connection.js";
import type { HandshakeAttempt } from "./source-diagnostics.js";

vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn() }));
afterEach(() => { vi.mocked(delay).mockReset(); });

const signal = () => new AbortController().signal;
const timeout = () => new Error("MCP error -32001: Request timed out");
const session = () => ({ connect: vi.fn(async (_signal: AbortSignal) => {}),
  listTools: vi.fn(async (_signal: AbortSignal) => ["read"]), close: vi.fn(async () => {}) });
const waitForAbort = (signal: AbortSignal) => new Promise<never>((_resolve, reject) => {
  if (signal.aborted) reject(signal.reason);
  else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
});

it.each(["initialization", "tool discovery"])("recovers %s with a fresh session and closes the failed one first", async stage => {
  const first = session(), second = session();
  if (stage === "initialization") first.connect.mockRejectedValue(timeout());
  else first.listTools.mockRejectedValue(timeout());
  const create = vi.fn().mockReturnValueOnce(first).mockImplementationOnce(() => {
    expect(first.close).toHaveBeenCalledTimes(1); return second;
  });
  expect(await establishSourceConnection(create, ["read"], signal(), { retryDelayMs: 0 })).toBe(second);
  expect(create).toHaveBeenCalledTimes(2);
  expect(second.close).not.toHaveBeenCalled();
  if (stage === "initialization") expect(first.listTools).not.toHaveBeenCalled();
});

it.each([
  { message: "fetch failed", waits: [1000, 2000, 4000] },
  { message: "HTTP 429", waits: [5000, 10000, 20000] },
])("recovers from $message on the fourth attempt with increasing waits", async ({ message, waits }) => {
  const sessions = [session(), session(), session(), session()];
  const attempts: HandshakeAttempt[] = [];
  for (const s of sessions.slice(0, 3)) s.connect.mockRejectedValue(new Error(message));
  const create = () => sessions[attempts.length];
  const result = await establishSourceConnection(create, ["read"], signal(), { onAttempt: a => attempts.push(a) });
  expect(result).toBe(sessions[3]);
  expect(vi.mocked(delay).mock.calls.map(c => c[0])).toEqual(waits);
  expect(attempts.map(a => [a.attempt, a.outcome])).toEqual([[1, "failed"], [2, "failed"], [3, "failed"], [4, "connected"]]);
  for (const s of sessions.slice(0, 3)) expect(s.close).toHaveBeenCalledTimes(1);
  expect(result.close).not.toHaveBeenCalled();
});

it("respects a longer Retry-After from the failed setup stage", async () => {
  const first = { ...session(), http: [{ stage: "tool discovery" as const, status: 429, elapsedMs: 1, retryAfterSeconds: 12 }] };
  first.listTools.mockRejectedValue(new StreamableHTTPError(429, "Error POSTing to endpoint: "));
  const create = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(session());
  await establishSourceConnection(create, ["read"], signal());
  expect(vi.mocked(delay).mock.calls.map(c => c[0])).toEqual([12000]);
});

it.each([502, 503, 504])("retries MCP transport status %i without a status in the message", async status => {
  const first = session(), next = session(), attempts: HandshakeAttempt[] = [];
  first.connect.mockRejectedValue(new StreamableHTTPError(status, "Error POSTing to endpoint: Upstream failure"));
  const create = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(next);
  await expect(establishSourceConnection(create, ["read"], signal(), { onAttempt: a => attempts.push(a) })).resolves.toBe(next);
  expect(attempts[0]).toMatchObject({ status, failure: "transport", retryable: true });
  expect(vi.mocked(delay).mock.calls.map(c => c[0])).toEqual([1000]);
});

it("stops on an MCP permission error even when its text suggests a retry", async () => {
  const s = session(), attempts: HandshakeAttempt[] = [];
  s.connect.mockRejectedValue(new StreamableHTTPError(403, "Error POSTing to endpoint: Request timed out for this account"));
  await expect(establishSourceConnection(() => s, ["read"], signal(), { onAttempt: a => attempts.push(a) })).rejects.toThrow("HTTP 403");
  expect(attempts).toMatchObject([{ status: 403, failure: "access_denied", retryable: false }]);
  expect(delay).not.toHaveBeenCalled();
});

it("bounds repeated setup failures and names the stage without claiming any reads", async () => {
  const attempts: ReturnType<typeof session>[] = [];
  const create = () => { const s = session(); s.listTools.mockRejectedValue(timeout()); attempts.push(s); return s; };
  await expect(establishSourceConnection(create, ["read"], signal()))
    .rejects.toThrow("Source connection failed during tool discovery after 4 attempts: MCP error -32001: Request timed out. No source data was read.");
  expect(attempts).toHaveLength(4);
  expect(delay).toHaveBeenCalledTimes(3);
  for (const s of attempts) expect(s.close).toHaveBeenCalledTimes(1);
});

it.each([401, 403, 404])("does not retry permanent HTTP %i even if its diagnostic mentions a timeout", async status => {
  const s = session(); s.connect.mockRejectedValue(new Error(`HTTP ${status}: Request timed out for this account.`));
  const create = vi.fn(() => s);
  await expect(establishSourceConnection(create, ["read"], signal(), { retryDelayMs: 0 })).rejects.toThrow(`HTTP ${status}`);
  expect(create).toHaveBeenCalledTimes(1); expect(s.close).toHaveBeenCalledTimes(1);
});

it("rejects a changed tool catalog without repeated initialization", async () => {
  const s = session(); s.listTools.mockResolvedValue(["write"]);
  const create = vi.fn(() => s);
  await expect(establishSourceConnection(create, ["read"], signal())).rejects.toThrow("source tool set changed");
  expect(create).toHaveBeenCalledTimes(1); expect(s.close).toHaveBeenCalledTimes(1);
});

it("does not start setup after cancellation", async () => {
  const parent = new AbortController(); parent.abort(); const create = vi.fn(session);
  await expect(establishSourceConnection(create, ["read"], parent.signal)).rejects.toThrow("check was stopped");
  expect(create).not.toHaveBeenCalled();
});

it("closes the pending session and does not retry cancellation", async () => {
  const parent = new AbortController(), s = session();
  s.connect.mockImplementation(async () => { parent.abort(); throw timeout(); });
  const create = vi.fn(() => s);
  await expect(establishSourceConnection(create, ["read"], parent.signal)).rejects.toThrow("check was stopped");
  expect(create).toHaveBeenCalledTimes(1); expect(s.close).toHaveBeenCalledTimes(1);
});

it("honors cancellation between attempts", async () => {
  const parent = new AbortController(), s = session(); s.connect.mockRejectedValue(timeout());
  s.close.mockImplementation(async () => { parent.abort(); });
  const create = vi.fn(() => s);
  await expect(establishSourceConnection(create, ["read"], parent.signal)).rejects.toThrow("check was stopped");
  expect(create).toHaveBeenCalledTimes(1);
});

it("cancels the last wait without creating a fourth connection", async () => {
  const parent = new AbortController();
  const create = vi.fn(() => {
    const s = session(); s.connect.mockRejectedValue(new TypeError("fetch failed")); return s;
  });
  vi.mocked(delay).mockImplementation(async (ms, _, options) => {
    if (ms === 4000) parent.abort();
    options?.signal?.throwIfAborted();
  });
  await expect(establishSourceConnection(create, ["read"], parent.signal)).rejects.toThrow("check was stopped");
  expect(create).toHaveBeenCalledTimes(3);
});

it("uses the same setup deadline while waiting to retry", async () => {
  const s = session(); s.connect.mockRejectedValue(new TypeError("fetch failed"));
  const create = vi.fn(() => s);
  vi.mocked(delay).mockImplementation((_ms, _, options) => waitForAbort(options!.signal!));
  await expect(establishSourceConnection(create, ["read"], signal(), { budgetMs: 10 })).rejects.toThrow("setup timed out");
  expect(create).toHaveBeenCalledTimes(1);
  expect(s.close).toHaveBeenCalledTimes(1);
});

it("bounds the total setup time, including a hanging tool discovery", async () => {
  const s = session(); s.listTools.mockImplementation(waitForAbort); const create = vi.fn(() => s);
  await expect(establishSourceConnection(create, ["read"], signal(), { budgetMs: 10 })).rejects.toThrow("setup timed out after 0.01 seconds during tool discovery");
  expect(create).toHaveBeenCalledTimes(1); expect(s.close).toHaveBeenCalledTimes(1);
});

it("preserves a useful redacted diagnostic when cleanup also fails", async () => {
  const s = session(); s.connect.mockRejectedValue(new Error("HTTP 403: Bearer secret-token"));
  s.close.mockRejectedValue(new Error("Cleanup failed"));
  await expect(establishSourceConnection(() => s, ["read"], signal())).rejects.toThrow("HTTP 403: Bearer [redacted]");
});
