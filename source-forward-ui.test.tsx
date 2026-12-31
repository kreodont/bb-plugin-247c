// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { renderSlot, type RenderedSlot } from "@get-bb/plugin-sdk/testing/app";
import { forwardTargets as contract } from "./source-forward-contracts.js";
import { ForwardSourceForm } from "./source-forward-ui.js";

const mounts: RenderedSlot[] = [];
afterEach(() => { for (const mount of mounts.splice(0)) mount.lifecycle.unmount(); });

const first = { id: "b", revision: 3, title: "AC_1-304 Invoice export", status: "waiting" };
const second = { id: "c", revision: 9, title: "AC_1-305 Payroll", status: "open" };
function render(truncated = false) {
  const submit = vi.fn(async () => {}), cancel = vi.fn(async () => {});
  const forwardTargets = vi.fn(async (input: unknown) => {
    const { query, offset } = contract.input.parse(input);
    return query ? { items: query === "Payroll" ? [second] : [], nextOffset: null } :
      offset ? { items: [second], nextOffset: null } : { items: [first], nextOffset: 1 };
  });
  const slot = renderSlot({ component: ForwardSourceForm }, {
    interaction: { id: "check", threadId: "source-chat", title: "Forward messages?", createdAt: 0, expiresAt: null,
      payload: { updateId: "119d9512-f2af-4bfc-8700-45291d96418b", reason: "uncertain", origin: "a", suggestedId: first.id,
        messages: [{ ref: "m1", truncated, source: "teams", occurredAt: "2026-08-03T11:00:00Z", url: "https://teams.microsoft.com/l/message/a/1", excerpt: "Can we start?" }] } },
    submit, cancel,
  }, { rpc: { forwardTargets, forwardQuotes: async (input: unknown) => (input as { offset: number }).offset
    ? { quotes: ["Last quote."], nextOffset: null } : { quotes: ["The first full quote."], nextOffset: 1 } } });
  mounts.push(slot);
  return { slot, submit, cancel, forwardTargets };
}

it("lets the user review all long quotes without submitting a selection", async () => {
  const { slot, submit } = render(true);
  fireEvent.click(await slot.findByRole("button", { name: "Read full quotes" }));
  await slot.findByText("The first full quote.");
  fireEvent.click(await slot.findByRole("button", { name: "Show more quotes" }));
  await slot.findByText("Last quote.");
  expect(slot.getByText("The first full quote.")).toBeTruthy();
  expect(slot.queryByRole("button", { name: "Show more quotes" })).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it("shows the source and a suggestion, requires an explicit selection and submits only the chosen task revision", async () => {
  const { slot, submit, cancel, forwardTargets } = render();
  const suggestion = await slot.findByRole("radio", { name: /Invoice export.*Waiting for response.*Suggested/ });
  expect(slot.getByText("Can we start?")).toBeTruthy();
  expect(slot.getByRole("link").getAttribute("href")).toBe("https://teams.microsoft.com/l/message/a/1");
  const button = slot.getByRole("button", { name: "Forward message" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect((suggestion as HTMLInputElement).checked).toBe(false);
  fireEvent.click(slot.getByRole("button", { name: "Show more tasks" }));
  fireEvent.click(await slot.findByRole("radio", { name: /Payroll/ }));
  expect(forwardTargets).toHaveBeenLastCalledWith({ origin: "a", suggestedId: first.id, query: "", offset: 1 });
  expect(slot.getAllByRole("radio")).toHaveLength(2);
  fireEvent.click(button);
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ id: "c", revision: 9 }));
  expect(cancel).not.toHaveBeenCalled();
});

it("clears a stale selection on search and lets the user cancel without a destination", async () => {
  const { slot, submit, cancel } = render();
  fireEvent.click(await slot.findByRole("radio", { name: /Invoice export/ }));
  const search = slot.getByRole("textbox", { name: "Find a destination task" });
  fireEvent.change(search, { target: { value: "Payroll" } });
  expect((slot.getByRole("button", { name: "Forward message" }) as HTMLButtonElement).disabled).toBe(true);
  await slot.findByRole("radio", { name: /Payroll/ });
  expect(slot.queryByText(first.title)).toBeNull();
  fireEvent.change(search, { target: { value: "unknown" } });
  await slot.findByText("No matching open or waiting tasks.");
  fireEvent.click(slot.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  expect(submit).not.toHaveBeenCalled();
});
