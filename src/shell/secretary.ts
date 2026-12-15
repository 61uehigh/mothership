import type { Agent } from "@/features/sessions/model/Agent";
import type { Tab } from "@/shell/tabs";
import type { Translate } from "@/ui/i18n/translate";
import { reportFailure } from "@/ui/notices";
import { fetchJson, jsonRequest } from "@/ui/useJson";

/**
 * ### secretaryOf
 *
 * @returns The secretary among your sessions, or `undefined` before it is first made.
 */
export function secretaryOf(agents: ReadonlyArray<Agent>): Agent | undefined {
  return agents.find((agent) => agent.origin === "secretary");
}

/**
 * ### openSecretary
 *
 * Opens the secretary's tab, making the secretary first when there is none
 * yet. A failure to make it is shown as a notice.
 *
 * @param open - Opens a tab in the workbench.
 */
export async function openSecretary(agents: ReadonlyArray<Agent>, open: (tab: Tab) => void, t: Translate): Promise<void> {
  const existing = secretaryOf(agents);
  if (existing !== undefined) return open({ kind: "session", agentId: existing.id });
  const made = await fetchJson<Agent>("/api/secretary", jsonRequest("POST", {}));
  if (reportFailure(t("secretary.openFailed"), made)) open({ kind: "session", agentId: made.data.id });
}

/**
 * ### startNewConversation
 *
 * Starts the secretary's conversation afresh (`POST /api/secretary/conversation`);
 * a refusal, e.g. while its turn is running, is shown as a notice.
 */
export async function startNewConversation(t: Translate): Promise<void> {
  reportFailure(t("secretary.newConversationFailed"), await fetchJson<Agent>("/api/secretary/conversation", jsonRequest("POST", {})));
}
