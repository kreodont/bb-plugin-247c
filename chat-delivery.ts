import type { BbPluginApi } from "@get-bb/plugin-sdk";

// An interrupted send may have reached BB. Look for its unique marker in
// pending input and the conversation before reporting an uncertain delivery.
export async function confirmedChatDelivery(bb: BbPluginApi, threadId: string, marker: string): Promise<"sent" | "queued" | null> {
  const queued = await bb.sdk.threads.queuedMessages.list({ threadId });
  if (queued.some(message => message.content.some(part => part.type === "text" && part.text.includes(marker)))) return "queued";
  const page = await bb.sdk.threads.timeline({ threadId, segmentLimit: "100", includeNestedRows: "false", summaryOnly: "false", deferContent: "false" });
  if (page.rows.some(row => row.kind === "conversation" && row.role === "user" && row.text?.includes(marker))) return "sent";
  return null;
}
