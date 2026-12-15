// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { OpenPatchWindow, PatchWindowLinks } from "./window-links.js";

const path = "/data/thread-storage/thr_one/files/report.diff";
const href = "file://" + path + "#L14";
const events: (() => void)[] = [];
afterEach(() => {
  events.splice(0).forEach(stop => stop());
  cleanup();
  vi.restoreAllMocks();
});

function mount(enabled = true) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const add = vi.spyOn(window, "addEventListener");
  const open = vi.fn(async (_input: unknown) => ({ opened: true }));
  const slot = renderSlot({ component: PatchWindowLinks }, {}, {
    settings: { patchLinksInWindow: enabled }, rpc: { editorOpenReview: open },
  });
  const a = document.createElement("a");
  a.href = href;
  const span = document.createElement("span");
  a.append(span);
  document.body.append(a);
  const fallback = vi.fn((e: Event) => e.preventDefault());
  a.addEventListener("click", fallback);
  events.push(() => { a.remove(); slot.lifecycle.unmount(); });
  // jsdom dispatches only untrusted events. Drive the installed capture
  // callback with the same fields a browser supplies for a physical click.
  const registered = add.mock.calls.find(([name, , capture]) => name === "click" && capture === true);
  function click(options: Partial<MouseEvent> = {}) {
    const event = { isTrusted: true, button: 0, composedPath: () => [span, a],
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...options };
    if (registered) (registered[1] as EventListener)(event as unknown as MouseEvent);
    return event;
  }
  return { a, fallback, open, click };
}

it("handles an ordinary header click and sends the exact path and line once", async () => {
  const { click, open, fallback, a } = mount();
  expect(click().preventDefault).toHaveBeenCalledOnce();
  await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith({ path, threadId: "thr_one", line: 14 }));
  expect(fallback).not.toHaveBeenCalled();
  expect(a.href).toBe(href);
});

it("respects the setting, modifier keys, context actions, untrusted clicks and downloads", () => {
  const { click, open, a } = mount();
  for (const options of [{ isTrusted: false }, { defaultPrevented: true }, { button: 1 }, { button: 2 },
    { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
    expect(click(options).preventDefault).not.toHaveBeenCalled();
  }
  a.download = "patch";
  expect(click().preventDefault).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it("does not capture clicks when turned off", () => {
  const { click, open } = mount(false);
  expect(click().preventDefault).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it("replays ordinary links once when an opener declines or the plugin cannot launch", async () => {
  const { click, open, fallback } = mount();
  open.mockResolvedValueOnce({ opened: false }).mockRejectedValueOnce(new Error("not available"));
  click();
  await waitFor(() => expect(fallback).toHaveBeenCalledOnce());
  click();
  await waitFor(() => expect(fallback).toHaveBeenCalledTimes(2));
  expect(open).toHaveBeenCalledTimes(2);
});

it("does not replay a replaced link if a slow open fails", async () => {
  const { click, open, fallback, a } = mount();
  open.mockResolvedValueOnce({ opened: false });
  click();
  a.href = "file:///work/elsewhere";
  await waitFor(() => expect(open).toHaveBeenCalledOnce());
  expect(fallback).not.toHaveBeenCalled();
});

it("opens the selected file explicitly from the panel only after a save", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const open = vi.fn(async () => ({ opened: true }));
  const slot = renderSlot({ component: OpenPatchWindow }, { path, line: 14, saved: false }, {
    rpc: { editorOpenReview: open },
  });
  events.push(() => slot.lifecycle.unmount());
  const button = screen.getByRole("button", { name: "Open in separate window" });
  expect(button).toHaveProperty("disabled", true);
  slot.lifecycle.rerender(<OpenPatchWindow path={path} line={17} saved />);
  fireEvent.click(button);
  await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith({ path, threadId: "thr_one", line: 17 }));
});
