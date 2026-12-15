import type { Agent } from "@/features/sessions/model/Agent";
import type { Translate } from "@/ui/i18n/translate";

/**
 * ### sessionName
 *
 * @returns The name to show for a session: its own, except the secretary's,
 *   which your screen words in your language (its stored name is for agents).
 */
export function sessionName(agent: Pick<Agent, "name" | "origin">, t: Translate): string {
  return agent.origin === "secretary" ? t("secretary.name") : agent.name;
}
