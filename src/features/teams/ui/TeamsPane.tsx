"use client";

import { Archive, ChevronRight, GitBranch, LoaderCircle, Plus, Settings } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import type { Agent } from "@/features/sessions/model/Agent";
import { AGENT_KIND_LABELS } from "@/features/sessions/model/AgentEvents";
import { teamOf } from "@/features/sessions/model/Family";
import { leadLabel } from "@/features/sessions/model/Lead";
import { sessionsToContinue } from "@/features/sessions/model/Restart";
import { assignRefusal } from "@/features/teams/model/Team";
import { assignmentState, teamGroups, teamSummary, type TeamGroup, type TeamSummary } from "@/features/teams/model/teamWork";
import { SecretaryRow } from "@/features/teams/ui/SecretaryRow";
import { PaneHeader } from "@/shell/PaneHeader";
import { openSettingsPage } from "@/shell/settingsPage";
import { useShell } from "@/shell/shellContext";
import { useTeams } from "@/shell/teams";
import { useWorkbench } from "@/shell/workbenchContext";
import { REVEAL_ON_HOVER } from "@/ui/hoverReveal";
import { useFormat } from "@/ui/i18n/format";
import type { Translate } from "@/ui/i18n/translate";
import { useT } from "@/ui/i18n/useT";
import { ICON_BUTTON, ROW_ACTION } from "@/ui/iconButtons";
import { reportFailure } from "@/ui/notices";
import { ROW_HOVER, SELECTED_ROW } from "@/ui/selection";
import { fetchText, jsonRequest } from "@/ui/useJson";
import { useNow } from "@/ui/useNow";
import { useToggleSet } from "@/ui/useToggleSet";

const CLOCK_TICK_MS = 30_000;

const DOT: Record<Agent["status"], string> = {
  running: "bg-teal-400",
  idle: "bg-green-500",
  failed: "bg-red-500",
  interrupted: "bg-amber-400",
};

/** A team's work in a few words, e.g. "2 working · 1 needs you"; idle work is counted only when nothing else is going on. */
function summaryText(t: Translate, { working, needsYou, total }: TeamSummary): string {
  if (total === 0) return t("teams.summary.none");
  const parts = [
    working > 0 ? t("teams.summary.working", { count: working }) : undefined,
    needsYou > 0 ? t(needsYou === 1 ? "teams.summary.needsYou.one" : "teams.summary.needsYou.other", { count: needsYou }) : undefined,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : t("teams.summary.idle", { count: total });
}

/**
 * ### TeamsPane
 *
 * Left sidebar list of your teams, under the secretary that hands them work
 * ({@link SecretaryRow}): each team, the work given to it (one lead
 * session per piece of work, latest activity first), and under each lead the
 * sub-agents it created. A team's row sums its work up ("2 working · 1 needs
 * you"), opens the team's tab, and its + starts new work for it; the arrow
 * beside it folds its work away. Sessions that belong to a team
 * are listed here instead of under Sessions; archived ones are in Sessions'
 * Archived group, with every other archived session. A click previews a
 * session; a double click pins its tab.
 */
export function TeamsPane() {
  const t = useT();
  const { relativeTime } = useFormat();
  const { agents, questions, openNewAgent } = useShell();
  const workbench = useWorkbench();
  const now = useNow(CLOCK_TICK_MS);
  const teams = useTeams();
  const [folded, toggleFolded] = useToggleSet<string>();
  const waiting = useMemo(() => new Set(questions.filter((question) => question.status === "open").map((question) => question.agentId)), [questions]);
  // Without the teams (still loading, or the file can't be read) work is still listed, under its team's id.
  const groups = useMemo(() => teamGroups(teams.data?.teams ?? [], agents), [teams.data, agents]);
  const activeAgent = workbench.active?.tab.kind === "session" ? workbench.active.tab.agentId : undefined;
  const activeTeam = workbench.active?.tab.kind === "team" ? workbench.active.tab.teamId : undefined;
  const openManage = () => openSettingsPage("workspace/teams", () => workbench.open({ kind: "settings" }));

  function archive(agent: Agent) {
    void fetchText(`/api/agents/${agent.id}/archive`, jsonRequest("POST", { archived: true })).then((result) => reportFailure(t("sessions.action.archiveFailed"), result));
  }

  function sessionButton(agent: Agent, depth: number, children: ReactNode) {
    return (
      <button
        type="button"
        onClick={() => workbench.open({ kind: "session", agentId: agent.id }, { preview: true })}
        onDoubleClick={() => workbench.open({ kind: "session", agentId: agent.id })}
        className={`flex w-full items-start gap-2 rounded-md px-2 py-1 text-left ${agent.id === activeAgent ? SELECTED_ROW : ROW_HOVER}`}
        style={{ paddingLeft: 8 + depth * 14 }}
      >
        {children}
      </button>
    );
  }

  /** One piece of work: its lead, then the sub-agents under it. */
  function assignment(lead: Agent) {
    const members = teamOf(lead, agents).filter((member) => member.agent.archivedAt === undefined);
    const state = assignmentState(lead, agents, waiting);
    const needsYou = state === "needs-you";
    const detail = needsYou
      ? waiting.has(lead.id)
        ? t("sessions.status.needsYou")
        : t("sessions.pane.needsYouSubAgent")
      : sessionsToContinue(lead.id, agents).length > 0
        ? t("sessions.pane.stoppedByRestart")
        : (lead.statusNote ?? [leadLabel(lead), lead.worktree?.state === "active" ? lead.worktree.branch : undefined].filter(Boolean).join(" · "));
    return (
      <li key={lead.id}>
        <div className="group relative">
          <span className={`absolute right-1 top-1 z-10 gap-0.5 rounded bg-zinc-100 dark:bg-zinc-900 ${REVEAL_ON_HOVER}`}>
            <button type="button" aria-label={t("sessions.pane.archiveNamed", { name: lead.name })} title={t("sessions.common.archive")} className={ROW_ACTION} onClick={() => archive(lead)}>
              <Archive size={13} />
            </button>
          </span>
          {sessionButton(
            lead,
            1,
            <>
              {state === "working" ? (
                <LoaderCircle size={12} aria-label={t("sessions.status.working")} className="mt-0.5 shrink-0 animate-spin text-teal-500 dark:text-teal-400" />
              ) : (
                <span className={`mt-1.5 size-2 shrink-0 rounded-full ${needsYou ? "animate-pulse bg-amber-500" : DOT[lead.status]}`} />
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-baseline gap-2">
                  <span className="truncate text-[13px]">{lead.name}</span>
                  {now > 0 && <span className="ml-auto shrink-0 whitespace-nowrap text-[10px] text-zinc-500">{relativeTime(lead.lastActivityAt, now)}</span>}
                </span>
                <span className={`flex items-center gap-1 truncate text-[11px] ${needsYou ? "text-amber-600 dark:text-amber-400" : "text-zinc-500"}`}>
                  {lead.worktree?.state === "active" && !needsYou && lead.statusNote === undefined && <GitBranch size={10} aria-hidden />}
                  <span className="truncate">{detail}</span>
                </span>
              </span>
            </>,
          )}
        </div>
        {members.length > 0 && (
          <ul>
            {members.map(({ agent, depth }) => {
              const asked = waiting.has(agent.id);
              return (
                <li key={agent.id}>
                  {sessionButton(
                    agent,
                    depth + 1,
                    <>
                      {agent.status === "running" && !asked ? (
                        <LoaderCircle size={11} aria-label={t("sessions.status.working")} className="mt-0.5 shrink-0 animate-spin text-teal-500 dark:text-teal-400" />
                      ) : (
                        <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${asked ? "animate-pulse bg-amber-500" : DOT[agent.status]}`} />
                      )}
                      <span className="min-w-0 flex-1 truncate text-xs">{agent.name}</span>
                      <span className={`shrink-0 text-[10px] ${asked ? "text-amber-600 dark:text-amber-400" : "text-zinc-500"}`}>
                        {asked ? t("sessions.status.needsYou") : (agent.role ?? AGENT_KIND_LABELS[agent.provider])}
                      </span>
                    </>,
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </li>
    );
  }

  function group({ teamId, team, assignments }: TeamGroup) {
    const open = !folded.has(teamId);
    const summary = teamSummary(teamId, agents, waiting);
    const name = team?.name ?? t("teams.pane.removedTeam");
    const takesWork = team !== undefined && assignRefusal(team) === undefined;
    const chip = team === undefined ? undefined : team.archivedAt !== undefined ? t("teams.pane.archived") : team.paused ? t("teams.pane.paused") : undefined;
    return (
      <section key={teamId} className="mb-1">
        <div className="group relative">
          {takesWork && (
            <span className={`absolute right-1 top-0.5 z-10 rounded bg-zinc-100 dark:bg-zinc-900 ${REVEAL_ON_HOVER}`}>
              <button type="button" aria-label={t("teams.pane.giveWork", { name })} title={t("teams.pane.giveWorkTitle")} className={ROW_ACTION} onClick={() => openNewAgent({ teamId })}>
                <Plus size={13} />
              </button>
            </span>
          )}
          <div className={`flex items-center rounded-md ${activeTeam === teamId ? SELECTED_ROW : ROW_HOVER}`}>
            <button type="button" aria-expanded={open} aria-label={t("teams.pane.foldTeam", { name })} onClick={() => toggleFolded(teamId)} className="shrink-0 py-1.5 pl-2 pr-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
              <ChevronRight size={12} aria-hidden className={`transition-transform ${open ? "rotate-90" : ""}`} />
            </button>
            <button
              type="button"
              title={team === undefined ? t("teams.pane.removedTeamTitle") : team.charter === "" ? t("teams.pane.openTeam", { name }) : team.charter}
              // A team whose settings are gone has no page; its work is still listed below.
              disabled={team === undefined}
              onClick={() => workbench.open({ kind: "team", teamId, title: name }, { preview: true })}
              onDoubleClick={() => workbench.open({ kind: "team", teamId, title: name })}
              className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pr-2 text-left"
            >
              <span className={`min-w-0 truncate text-[13px] font-medium ${team === undefined ? "italic text-zinc-500" : ""}`}>{name}</span>
              {chip !== undefined && <span className="shrink-0 rounded-full bg-zinc-200 px-1.5 text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">{chip}</span>}
              <span className={`ml-auto shrink-0 whitespace-nowrap text-[11px] ${summary.needsYou > 0 ? "text-amber-600 dark:text-amber-400" : "text-zinc-500"}`}>{summaryText(t, summary)}</span>
            </button>
          </div>
        </div>
        {open &&
          (assignments.length === 0 ? (
            <p className="py-1 pl-[22px] pr-2 text-[11px] text-zinc-500">{takesWork ? t("teams.pane.noWork") : t("teams.pane.noWorkClosed")}</p>
          ) : (
            <ul>{assignments.map(assignment)}</ul>
          ))}
      </section>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader title={t("section.teams")}>
        <button type="button" aria-label={t("teams.pane.manage")} title={t("teams.pane.manageTitle")} className={ICON_BUTTON} onClick={openManage}>
          <Settings size={14} />
        </button>
      </PaneHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
        <SecretaryRow />
        {teams.error !== undefined && (
          <p role="alert" className="whitespace-pre-wrap px-2 py-1 text-xs text-red-600 dark:text-red-400">
            {teams.error}
          </p>
        )}
        {teams.data === undefined && teams.error === undefined && groups.length === 0 && <p className="px-2 py-4 text-xs text-zinc-500">{t("teams.pane.reading")}</p>}
        {teams.data !== undefined && groups.length === 0 && (
          <div className="flex flex-col items-start gap-2 px-2 py-4">
            <p className="text-xs text-zinc-500">{t("teams.pane.empty")}</p>
            <button type="button" className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800" onClick={openManage}>
              {t("teams.pane.create")}
            </button>
          </div>
        )}
        {(teams.data !== undefined || teams.error !== undefined) && groups.map(group)}
      </div>
    </div>
  );
}
