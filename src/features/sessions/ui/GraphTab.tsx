"use client";

import { useEffect, useRef, useState } from "react";
import { History } from "lucide-react";
import { openSettingsPage } from "@/shell/settingsPage";
import { useLiveMessages, useShell } from "@/shell/shellContext";
import { useTeams } from "@/shell/teams";
import { AgentGraph } from "@/features/sessions/ui/graph/AgentGraph";
import { useGraphTraffic } from "@/features/sessions/ui/graph/useGraphTraffic";
import { useJson } from "@/ui/useJson";
import { useNow } from "@/ui/useNow";
import { useWorkbenchActions } from "@/shell/workbenchContext";
import type { Agent } from "@/features/sessions/model/Agent";
import type { NativeSubagent } from "@/features/sessions/model/Subagents";
import { useT } from "@/ui/i18n/useT";

/** Live sub-agent steps come fast; one refetch per burst is enough. */
const REFETCH_DELAY_MS = 600;

const CLOCK_TICK_MS = 30_000;

/** Hides an agent that was archived, and with it everything under it. */
function withoutArchived(agents: Array<Agent>): Array<Agent> {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const archived = (agent: Agent | undefined, hops = 0): boolean =>
    agent !== undefined && hops < 20 && (agent.archivedAt !== undefined || archived(agent.parentId === undefined ? undefined : byId.get(agent.parentId), hops + 1));
  return agents.filter((agent) => !archived(agent));
}

/**
 * ### GraphTab
 *
 * Everything that works for you as one tree, with you at the top: your
 * teams, each team's leads, their sub-agents, and the sub-agents a provider
 * ran on its own (Claude's Agent tool), which update live. Messages travel
 * along the edges as they are sent; clicking an agent opens its session and
 * clicking a team opens its settings. Archived sessions are left out unless asked for.
 */
export function GraphTab() {
  const t = useT();
  const { agents, questions, subscribe } = useShell();
  const messages = useLiveMessages();
  const teams = useTeams().data?.teams ?? [];
  const [showArchived, setShowArchived] = useState(false);
  const traffic = useGraphTraffic({ agents, messages, subscribe });
  const native = useJson<{ subagents: Record<string, Array<NativeSubagent>> }>("/api/agents/subagents", { keepPrevious: true });
  const { reload } = native;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribe((update) => {
      // A sub-agent started, progressed, or finished, or a turn ended (which settles running ones).
      const relevant =
        (update.type === "event" && update.record.event.type === "subagent") || (update.type === "agent" && update.agent.status !== "running");
      if (!relevant) return;
      clearTimeout(timer);
      timer = setTimeout(reload, REFETCH_DELAY_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [subscribe, reload]);
  const room = useRef<HTMLDivElement>(null);
  const [roomWidth, setRoomWidth] = useState(0);
  useEffect(() => {
    const element = room.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => setRoomWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const workbench = useWorkbenchActions();
  const now = useNow(CLOCK_TICK_MS);
  const shown = showArchived ? agents : withoutArchived(agents);
  const working = new Set(shown.map((agent) => agent.teamId));
  const groups = teams.filter((team) => team.archivedAt === undefined || working.has(team.id)).map((team) => ({ id: team.id, name: team.name }));
  const hidden = agents.length - shown.length;
  // A tree too wide for the tab even at its smallest opens on its middle, where you are, not on its left edge.
  const nodeCount = shown.length + groups.length;
  const measured = roomWidth > 0;
  useEffect(() => {
    const element = room.current;
    if (element !== null && measured) element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
  }, [measured, nodeCount]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={room} className="min-h-0 flex-1 overflow-auto">
        {shown.length === 0 && groups.length === 0 ? (
          <p className="p-6 text-sm text-zinc-500">{t("sessions.graph.empty")}</p>
        ) : (
          <AgentGraph
            agents={shown}
            groups={groups}
            hubId={shown.find((agent) => agent.origin === "secretary")?.id}
            fitWidth={roomWidth}
            messages={messages}
            questions={questions}
            packets={traffic.packets}
            now={now}
            native={native.data?.subagents}
            onSelect={(id) => workbench.open({ kind: "session", agentId: id })}
            onSelectGroup={() => openSettingsPage("workspace/teams", () => workbench.open({ kind: "settings" }))}
            onPacketDone={traffic.done}
          />
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-zinc-200 px-4 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-800">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2 rounded-full bg-violet-600" /> {t("sessions.graph.legend.message")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2 rounded-full bg-emerald-600" /> {t("sessions.graph.legend.report")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2 rounded-full bg-amber-400" /> {t("sessions.graph.legend.question")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-6 border-t-2 border-dashed border-teal-500" /> {t("sessions.graph.legend.working")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-3 rounded-full border border-dashed border-zinc-400" /> {t("sessions.graph.nativeLegend")}
        </span>
        <span className="ml-auto inline-flex items-center gap-4">
          {(hidden > 0 || showArchived) && (
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
              {t("sessions.graph.showArchived")}
            </label>
          )}
          <button
            type="button"
            onClick={traffic.replay}
            disabled={messages.length === 0}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-zinc-100 disabled:opacity-50 dark:hover:bg-zinc-800"
          >
            <History size={12} aria-hidden /> {t("sessions.graph.replay")}
          </button>
        </span>
      </footer>
    </div>
  );
}
