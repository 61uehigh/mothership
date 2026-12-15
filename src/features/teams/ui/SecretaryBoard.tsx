"use client";

import { useMemo } from "react";
import { teamSummary } from "@/features/teams/model/teamWork";
import { openSettingsPage } from "@/shell/settingsPage";
import { useShell } from "@/shell/shellContext";
import { useTeams } from "@/shell/teams";
import { useWorkbenchActions } from "@/shell/workbenchContext";
import { useT } from "@/ui/i18n/useT";

/**
 * ### SecretaryBoard
 *
 * The strip above the secretary's conversation: every team in use with what
 * it is doing now (needs you, working, or idle), so you see the whole
 * company while talking to one session. A team opens its tab; with no
 * teams yet it says so and offers to make one, since the secretary can only
 * hand work to teams.
 */
export function SecretaryBoard() {
  const t = useT();
  const { agents, questions } = useShell();
  const workbench = useWorkbenchActions();
  const teams = useTeams();
  const waiting = useMemo(() => new Set(questions.filter((question) => question.status === "open").map((question) => question.agentId)), [questions]);
  const inUse = (teams.data?.teams ?? []).filter((team) => team.archivedAt === undefined).sort((a, b) => a.createdAt - b.createdAt);
  const manage = () => openSettingsPage("workspace/teams", () => workbench.open({ kind: "settings" }));

  if (teams.data === undefined) return undefined;
  if (inUse.length === 0) {
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-200 px-4 py-2 text-xs text-zinc-500 dark:border-zinc-800">
        {t("secretary.board.noTeams")}
        <button type="button" className="rounded-md border border-zinc-300 px-2 py-0.5 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800" onClick={manage}>
          {t("teams.pane.create")}
        </button>
      </div>
    );
  }
  return (
    <ul aria-label={t("secretary.board.label")} className="flex shrink-0 flex-wrap gap-1.5 border-b border-zinc-200 px-4 py-2 dark:border-zinc-800">
      {inUse.map((team) => {
        const { working, needsYou } = teamSummary(team.id, agents, waiting);
        const state = team.paused
          ? { dot: "bg-zinc-400", text: t("teams.pane.paused") }
          : needsYou > 0
            ? { dot: "bg-amber-400", text: t(needsYou === 1 ? "teams.summary.needsYou.one" : "teams.summary.needsYou.other", { count: needsYou }) }
            : working > 0
              ? { dot: "bg-teal-400 animate-pulse", text: t("teams.summary.working", { count: working }) }
              : { dot: "bg-zinc-300 dark:bg-zinc-600", text: t("secretary.board.idle") };
        return (
          <li key={team.id}>
            <button
              type="button"
              title={team.charter === "" ? undefined : team.charter}
              onClick={() => workbench.open({ kind: "team", teamId: team.id, title: team.name })}
              className="flex items-center gap-1.5 rounded-full border border-zinc-200 px-2.5 py-0.5 text-xs hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800"
            >
              <span className={`inline-block size-1.5 rounded-full ${state.dot}`} />
              <span className="max-w-40 truncate font-medium">{team.name}</span>
              <span className={needsYou > 0 && !team.paused ? "text-amber-600 dark:text-amber-400" : "text-zinc-500"}>{state.text}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
