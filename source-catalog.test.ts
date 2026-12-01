import { afterEach, expect, it, vi } from "vitest";
import { setTimeout as delay } from "node:timers/promises";
import { loadSourceCatalog } from "./source-catalog.js";
import { connectionAttemptSchema, type ConnectionAttempt } from "./source-diagnostics.js";

vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.mocked(delay).mockReset(); });
const entries = [{ id: "mcpsrv_gmail", display_name: "Gmail" }];
const success = () => Response.json({ data: entries });
const signal = () => new AbortController().signal;

it("recovers on attempt three after increasing waits and records each request separately", async () => {
  const request = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError("fetch failed"))
    .mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(success());
  vi.stubGlobal("fetch", request);
  const attempts: ConnectionAttempt[] = [];
  await expect(loadSourceCatalog("test-secret", signal(), a => attempts.push(a))).resolves.toEqual(entries);
  expect(request).toHaveBeenCalledTimes(3);
  expect(vi.mocked(delay).mock.calls.map(c => c[0])).toEqual([1000, 2000]);
  expect(attempts).toMatchObject([
    { source: "shared", attempt: 1, stage: "catalog", outcome: "failed", retryable: true, failure: "transport", http: [{ failed: true }] },
    { source: "shared", attempt: 2, stage: "catalog", outcome: "failed", retryable: true, status: 503, http: [{ status: 503 }] },
    { source: "shared", attempt: 3, stage: "catalog", outcome: "connected", retryable: false, http: [{ status: 200 }] },
  ]);
  for (const attempt of attempts) { connectionAttemptSchema.parse(attempt); expect(attempt.http).toHaveLength(1); }
  expect(JSON.stringify(attempts)).not.toContain("test-secret");
  expect(new Set(request.mock.calls.map(c => c[1]?.signal)).size).toBe(3);
});

it("stops after three failed requests without a fourth request or extra wait", async () => {
  const request = vi.fn<typeof fetch>().mockRejectedValue(new Error("fetch failed"));
  vi.stubGlobal("fetch", request);
  const attempts: ConnectionAttempt[] = [];
  await expect(loadSourceCatalog("test-secret", signal(), a => attempts.push(a))).rejects.toThrow("fetch failed");
  expect(request).toHaveBeenCalledTimes(3);
  expect(attempts.map(a => a.attempt)).toEqual([1, 2, 3]);
  expect(vi.mocked(delay).mock.calls.map(c => c[0])).toEqual([1000, 2000]);
});

it.each([429, 502, 503, 504])("recovers from HTTP %i and releases the failed response body", async status => {
  const failed = new Response("temporary error", { status }), cancel = vi.spyOn(failed.body!, "cancel");
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(failed).mockResolvedValueOnce(success());
  vi.stubGlobal("fetch", request);
  await expect(loadSourceCatalog("test-secret", signal())).resolves.toEqual(entries);
  expect(request).toHaveBeenCalledTimes(2);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(vi.mocked(delay).mock.calls.map(c => c[0])).toEqual([1000]);
});

it.each([401, 403, 404])("does not retry HTTP %i", async status => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
  vi.stubGlobal("fetch", request);
  await expect(loadSourceCatalog("test-secret", signal())).rejects.toThrow(`HTTP ${status}`);
  expect(request).toHaveBeenCalledTimes(1);
  expect(delay).not.toHaveBeenCalled();
});

it.each(["invalid JSON", '{"data":{}}'])("does not retry invalid catalog response %s", async body => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
  vi.stubGlobal("fetch", request);
  await expect(loadSourceCatalog("test-secret", signal())).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
  expect(delay).not.toHaveBeenCalled();
});

it("gives each timeout a fresh 20-second request deadline, including body reads", async () => {
  const deadlines: AbortController[] = [];
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
    const controller = new AbortController(); deadlines.push(controller); return controller.signal;
  });
  const request = vi.fn<typeof fetch>().mockImplementation(async () => {
    const response = success();
    vi.spyOn(response, "json").mockImplementation(async () => {
      deadlines.at(-1)!.abort(); throw new Error("The operation was aborted.");
    });
    return response;
  });
  vi.stubGlobal("fetch", request);
  const attempts: ConnectionAttempt[] = [];
  await expect(loadSourceCatalog("test-secret", signal(), a => attempts.push(a))).rejects.toThrow("timed out");
  expect(timeout.mock.calls.map(c => c[0])).toEqual([20000, 20000, 20000]);
  expect(attempts.map(a => [a.outcome, a.failure])).toEqual(Array(3).fill(["timed_out", "request_timeout"]));
  expect(request).toHaveBeenCalledTimes(3);
});

it("does not start a request when already cancelled", async () => {
  const parent = new AbortController(); parent.abort();
  const request = vi.fn<typeof fetch>(); vi.stubGlobal("fetch", request);
  await expect(loadSourceCatalog("test-secret", parent.signal)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled(); expect(delay).not.toHaveBeenCalled();
});

it("stops an in-flight request on cancellation without retrying", async () => {
  const parent = new AbortController(), attempts: ConnectionAttempt[] = [];
  const request = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    parent.abort(); init?.signal?.throwIfAborted(); return success();
  });
  vi.stubGlobal("fetch", request);
  await expect(loadSourceCatalog("test-secret", parent.signal, a => attempts.push(a))).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1); expect(delay).not.toHaveBeenCalled();
  expect(attempts).toMatchObject([{ outcome: "cancelled", retryable: false }]);
});

it("cancels the backoff without another request", async () => {
  const actual = await vi.importActual<typeof import("node:timers/promises")>("node:timers/promises");
  const parent = new AbortController();
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  vi.mocked(delay).mockImplementation((ms, value, options) => { started(); return actual.setTimeout(ms, value, options); });
  const request = vi.fn<typeof fetch>().mockRejectedValue(new Error("fetch failed")); vi.stubGlobal("fetch", request);
  const pending = expect(loadSourceCatalog("test-secret", parent.signal)).rejects.toThrow();
  await waiting; parent.abort(); await pending;
  expect(request).toHaveBeenCalledTimes(1);
  expect(delay).toHaveBeenCalledTimes(1);
});
