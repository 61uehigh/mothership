import type { AgentKind } from "@/features/sessions/model/AgentEvents";
import type { AgentAdapter } from "@/features/sessions/server/adapters/AgentAdapter";
import { claudeAdapter } from "@/features/sessions/server/adapters/claudeAdapter";
import { codexAdapter } from "@/features/sessions/server/adapters/codexAdapter";
import { geminiAdapter } from "@/features/sessions/server/adapters/geminiAdapter";

/**
 * ### ADAPTERS
 *
 * The adapter for every {@link AgentKind}. The `Record` type makes adding a
 * kind to `AGENT_KINDS` without an adapter here a type error.
 */
export const ADAPTERS: Record<AgentKind, AgentAdapter> = {
  claude: claudeAdapter,
  codex: codexAdapter,
  gemini: geminiAdapter,
};
