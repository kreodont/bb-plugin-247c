// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PluginAppBuilder } from "@get-bb/plugin-sdk/app";
import { DraftFence, registerDraftChecks, type FenceProps } from "./fence.js";
import { digest } from "./review.js";
import type { DraftResult } from "./contracts.js";

const fake = vi.hoisted(() => ({
  rpc: { call: vi.fn() }, copy: vi.fn(), error: vi.fn(), enabled: true, update: (_: unknown) => {},
}));
vi.mock("@get-bb/plugin-sdk/app", () => ({
  useRpc: () => fake.rpc, experimental_copyToClipboard: fake.copy,
  useRealtime: (_: string, callback: (v: unknown) => void) => { fake.update = callback; },
  useRealtimeConnectionState: () => "connected",
  useSettings: () => ({ values: { draftChecks: fake.enabled ? "{}" : "" } }),
}));
vi.mock("sonner", () => ({ toast: { error: fake.error } }));
const props: FenceProps = { message: { id: "m", threadId: "t", turnId: "turn", projectId: "project" },
  code: "Hi team,\n\nAll set.", language: "text", status: "closed", index: 2, Original: () => <span>Native block</span> };
const ready: DraftResult = { status: "complete", skill: "read", warnings: [], issues: [], digest: digest(props.code), model: "review" };
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  fake.enabled = true;
  fake.rpc.call.mockReset().mockResolvedValue(ready);
  fake.copy.mockReset().mockResolvedValue(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("registers for text only and tolerates a host without this slot", () => {
  const register = vi.fn();
  registerDraftChecks({ slots: { experimental_codeFenceRenderer: register } } as unknown as PluginAppBuilder);
  expect(register).toHaveBeenCalledWith({ id: "reply-drafts", languages: ["text"], component: DraftFence });
  expect(() => registerDraftChecks({ slots: {} } as PluginAppBuilder)).not.toThrow();
});

it("leaves unconfigured, incomplete, untracked and non-text fences native", async () => {
  fake.enabled = false;
  const ui = render(<DraftFence {...props} />);
  expect(screen.getByText("Native block")).toBeTruthy();
  fake.enabled = true;
  ui.rerender(<DraftFence {...props} status="streaming" />);
  ui.rerender(<DraftFence {...props} status="unclosed" />);
  ui.rerender(<DraftFence {...props} language="sql" />);
  expect(fake.rpc.call).not.toHaveBeenCalled();
  fake.rpc.call.mockResolvedValue(null);
  await act(async () => { ui.rerender(<DraftFence {...props} />); });
  expect(fake.rpc.call).toHaveBeenCalledWith("draftCheck", { threadId: "t", messageId: "m", turnId: "turn", index: 2 });
  expect(screen.getByText("Native block")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("shows issues without a click and copies exactly the unedited draft on override", async () => {
  fake.rpc.call.mockResolvedValue({ ...ready, skill: "missing", warnings: ["Check the greeting."], issues: ["<script>test</script>"] });
  render(<DraftFence {...props} />);
  expect(await screen.findByText("Check the greeting.")).toBeTruthy();
  expect(screen.getByText(/No record of reading the writing skill/)).toBeTruthy();
  expect(screen.getByText("<script>test</script>")).toBeTruthy();
  expect(document.querySelector("script")).toBeNull();
  expect(fake.copy).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Copy anyway" }));
  expect(await screen.findByText("Copied")).toBeTruthy();
  expect(fake.copy).toHaveBeenCalledExactlyOnceWith({ text: props.code });
});

it("refreshes a visible block on a reviewer event and does not report a failed copy as successful", async () => {
  fake.rpc.call.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...ready, status: "checking" });
  render(<DraftFence {...props} />);
  act(() => fake.update({ threadId: "t" }));
  await screen.findByText("Checking style…");
  expect(screen.getByText("Copy anyway")).toBeTruthy();
  act(() => fake.update({ threadId: "t" }));
  await screen.findByText("No style issues found");
  fake.copy.mockResolvedValue(false);
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  await waitFor(() => expect(fake.error).toHaveBeenCalled());
  expect(screen.queryByText("Copied")).toBeNull();
});

it("cannot show a success for a changed block or a missing model result", async () => {
  const ui = render(<DraftFence {...props} code="Changed body" />);
  await screen.findByText("Could not verify the check for this text.");
  expect(screen.getByText("Copy anyway")).toBeTruthy();
  fake.rpc.call.mockResolvedValue({ ...ready, status: "unavailable", skill: "unknown" });
  ui.rerender(<DraftFence {...props} />);
  await screen.findByText("The writing skill read could not be verified.");
  expect(screen.getByText("Style check unavailable")).toBeTruthy();
  expect(screen.queryByText("Copy")).toBeNull();
});

it("shows a revision on completion without a click and keeps the original and its warning available", async () => {
  const rewrite = "All set.";
  fake.rpc.call.mockResolvedValueOnce({ ...ready, status: "checking" })
    .mockResolvedValue({ ...ready, skill: "missing", issues: ["Drop the greeting."], rewrite });
  const { container } = render(<DraftFence {...props} />);
  await screen.findByText("Checking style…");
  act(() => fake.update({ threadId: "t" }));
  expect(await screen.findByText("Revised draft")).toBeTruthy();
  expect(container.querySelector("pre")?.textContent).toBe(rewrite);
  expect(screen.getByText("Drop the greeting.")).toBeTruthy();
  expect(screen.getByText(/No record of reading/)).toBeTruthy();
  expect(fake.copy).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /rewrite/i })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  await screen.findByText("Copied");
  expect(fake.copy).toHaveBeenNthCalledWith(1, { text: rewrite });
  fireEvent.click(screen.getByText("Original draft"));
  expect(container.querySelector("details pre")?.textContent).toBe(props.code);
  fireEvent.click(screen.getByRole("button", { name: "Copy anyway" }));
  await waitFor(() => expect(fake.copy).toHaveBeenNthCalledWith(2, { text: props.code }));
  expect(fake.rpc.call).toHaveBeenCalledTimes(2);
});

it("never substitutes a stale rewrite or a result from a failed check", async () => {
  fake.rpc.call.mockResolvedValue({ ...ready, issues: ["Shorten."], rewrite: "Stale version." });
  const { container, rerender } = render(<DraftFence {...props} code="Updated text" />);
  await screen.findByText("Could not verify the check for this text.");
  expect(container.querySelector("pre")?.textContent).toBe("Updated text");
  fake.rpc.call.mockResolvedValue({ ...ready, status: "unavailable", issues: ["Shorten."], rewrite: "Stale version." });
  rerender(<DraftFence {...props} />);
  await screen.findByText("Style check unavailable");
  expect(container.querySelector("pre")?.textContent).toBe(props.code);
  expect(screen.queryByText("Stale version.")).toBeNull();
});
