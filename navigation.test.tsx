// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { NavigationFrame, useNavigationGuard, type UpdateStatus } from "./navigation.js";
import { prepareSearch } from "./search-ui.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); prepareSearch(""); });
function Guard({ check }: { check: () => boolean | Promise<boolean> }) {
  useNavigationGuard(check); return <p>Current page</p>;
}

it("names every place beside one search field, and marks where you are", () => {
  const view = render(<NavigationFrame subPath="tasks" today="2026-10-02" reported="3h 25m" goTo={vi.fn()} createTask={vi.fn()}><p>Tasks page</p></NavigationFrame>);
  const nav = view.getByRole("navigation", { name: "247C navigation" });
  const current = () => Array.from(nav.querySelectorAll("[aria-current=page]")).map(button => button.getAttribute("aria-label") ?? button.textContent);
  expect(Array.from(nav.querySelectorAll("button")).map(button => button.textContent || button.getAttribute("aria-label"))).toEqual(["Tasks", "New task", "Day3h 25m", "Updates", "System"]);
  expect(view.getByRole("searchbox", { name: "Search tasks, chats and notes" })).toBeTruthy();
  for (const [path, name] of [["", "Tasks"], ["proposals", "Tasks"], ["some-task", "Tasks"], ["day/2026-10-02", "Day. Reported today: 3h 25m"], ["report/week/2026-10-02", "Day. Reported today: 3h 25m"], ["system", "System"], ["updates", "Updates"], ["knowledge/note", "System"]]) {
    view.rerender(<NavigationFrame subPath={path} today="2026-10-02" reported="3h 25m" goTo={vi.fn()} createTask={vi.fn()}><p>{path}</p></NavigationFrame>);
    expect(current()).toEqual([name]);
  }
});

it("shows when the sources were last read and makes a failure visible", () => {
  const goTo = vi.fn(), frame = (updates?: UpdateStatus) => <NavigationFrame subPath="tasks" today="2026-10-02" updates={updates} goTo={goTo}><p>Tasks page</p></NavigationFrame>;
  const view = render(frame({ when: "16:03", detail: "Last check 2 Oct, 16:03. Next 2 Oct, 17:00", tone: "ok", running: false }));
  const button = view.getByRole("button", { name: "Updates. Last check 2 Oct, 16:03. Next 2 Oct, 17:00" });
  expect(button.textContent).toBe("Updates16:03"); expect(button.className).not.toContain("text-destructive");
  fireEvent.click(button); expect(goTo).toHaveBeenCalledWith("updates");
  view.rerender(frame({ when: "14:02", detail: "Source checks are failing. Last check 2 Oct, 14:02", tone: "failed", running: false }));
  const failed = view.getByRole("button", { name: /^Updates\. Source checks are failing/ });
  expect(failed.className).toContain("text-destructive"); expect(failed.textContent).toBe("Updates14:02");
  view.rerender(frame()); expect(view.getByRole("button", { name: "Updates" }).textContent).toBe("Updates");
});

it("saves edits before leaving a page and stays when saving fails", async () => {
  const goTo = vi.fn(), check = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const view = render(<NavigationFrame subPath="day/2026-10-02" today="2026-10-02" goTo={goTo}><Guard check={check} /></NavigationFrame>);
  fireEvent.click(view.getByRole("button", { name: "System" }));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1)); expect(goTo).not.toHaveBeenCalled();
  await waitFor(() => expect((view.getByRole("button", { name: "Tasks" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(view.getByRole("button", { name: "Tasks" }));
  await waitFor(() => expect(goTo).toHaveBeenCalledWith("tasks"));
});

it("returns directly to the originating thread after all saves", async () => {
  const order: string[] = [];
  const view = render(<NavigationFrame subPath="day/example/thread/thr_original" returnToThread={() => { order.push("thread"); }}><Guard check={async () => { order.push("save"); return true; }} /></NavigationFrame>);
  fireEvent.click(view.getByRole("button", { name: "Return to thread" }));
  await waitFor(() => expect(order).toEqual(["save", "thread"]));
});

it("waits for pending edits, ignores duplicate clicks and lets a failed save be retried", async () => {
  const goTo = vi.fn();
  let finish!: (ok: boolean) => void;
  const check = vi.fn<() => Promise<boolean>>().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(true);
  const view = render(<NavigationFrame subPath="day/2026-09-10" today="2026-09-10" goTo={goTo}><Guard check={check} /></NavigationFrame>);
  fireEvent.click(view.getByRole("button", { name: "Tasks" }));
  fireEvent.click(view.getByRole("button", { name: "System" }));
  expect(check).toHaveBeenCalledOnce(); expect(goTo).not.toHaveBeenCalled();
  expect(view.getByRole("status").textContent).toBe("Saving before navigation…");
  await act(async () => finish(false));
  expect(goTo).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "Tasks" }));
  await waitFor(() => expect(goTo).toHaveBeenCalledExactlyOnceWith("tasks"));
});

it("does not navigate from a different page, or after closing, when an old save finishes", async () => {
  for (const leave of ["page", "close"]) {
    const goTo = vi.fn();
    let finish!: (ok: boolean) => void;
    const check = () => new Promise<boolean>(resolve => { finish = resolve; });
    const view = render(<NavigationFrame subPath="day/2026-09-10" goTo={goTo}><Guard check={check} /></NavigationFrame>);
    fireEvent.click(view.getByRole("button", { name: "Tasks" }));
    if (leave === "page") view.rerender(<NavigationFrame subPath="system" goTo={goTo}><p>System</p></NavigationFrame>); else view.unmount();
    await act(async () => finish(true));
    expect(goTo).not.toHaveBeenCalled();
    cleanup();
  }
});

it("reports an unexpected save error without navigating", async () => {
  const goTo = vi.fn();
  const view = render(<NavigationFrame subPath="day" goTo={goTo}><Guard check={async () => { throw new Error("Save is unavailable"); }} /></NavigationFrame>);
  fireEvent.click(view.getByRole("button", { name: "Tasks" }));
  expect((await view.findByRole("alert")).textContent).toBe("Save is unavailable");
  expect(goTo).not.toHaveBeenCalled();
  expect((view.getByRole("button", { name: "Tasks" }) as HTMLButtonElement).disabled).toBe(false);
});

it("opens results while typing, once, and only after edits are saved", async () => {
  const goTo = vi.fn(), check = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const view = render(<NavigationFrame subPath="day/2026-10-02" goTo={goTo}><Guard check={check} /></NavigationFrame>);
  const field = view.getByRole("searchbox") as HTMLInputElement;
  fireEvent.change(field, { target: { value: "  " } });
  expect(check).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "in" } });
  await waitFor(() => expect(check).toHaveBeenCalledOnce());
  // The page kept an unsaved edit, so it stays. The words stay in the field too.
  expect(goTo).not.toHaveBeenCalled(); expect(field.value).toBe("in");
  await waitFor(() => { fireEvent.change(field, { target: { value: field.value + "v" } }); expect(goTo).toHaveBeenCalled(); });
  expect(new Set(goTo.mock.calls.map(call => call[0]))).toEqual(new Set(["search"]));
  expect(JSON.stringify(goTo.mock.calls)).not.toContain("inv");
  // Escape clears first. Leaving results forgets the words on other pages.
  fireEvent.keyDown(field, { key: "Escape" });
  expect(field.value).toBe("");
  fireEvent.change(field, { target: { value: "again" } });
  view.rerender(<NavigationFrame subPath="system" goTo={goTo}><p>System</p></NavigationFrame>);
  await waitFor(() => expect(field.value).toBe(""));
});
