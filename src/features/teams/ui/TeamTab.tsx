"use client";

import { CirclePause, CirclePlay, FileDiff, FolderOpen, GitBranch, Plus, Settings, Square, Users } from "lucide-react";
import { useEffect, useMemo, type ReactNode } from "react";
import type { Agent } from "@/features/sessions/model/Agent";
import { leadLabel } from "@/features/sessions/model/Lead";
import { assignRefusal, type Team } from "@/features/teams/model/Team";
import { assignmentsOf, teamSessions, USAGE_RECENT_DAYS, workStage, type TeamUsage, type UsageSum, type WorkStage } from "@/features/teams/model/teamWork";
import { TeamNotes } from "@/features/teams/ui/TeamNotes";
import { openSettingsPage } from "@/shell/settingsPage";
import { useShell } from "@/shell/shellContext";
import { afterTeamChange, useTeams } from "@/shell/teams";
import { useWorkbenchActions } from "@/shell/workbenchContext";
import { useFormat } from "@/ui/i18n/format";
import type { Translate } from "@/ui/i18n/translate";
import { useT } from "@/ui/i18n/useT";
import { reportFailure } from "@/ui/notices";
import { ROW_HOVER } from "@/ui/selection";
import { compactTokens, dollars } from "@/ui/usageNumbers";
import { fetchJson, jsonRequest, useJson } from "@/ui/useJson";
import { useNow } from "@/ui/useNow";

const CLOCK_TICK_MS = 30_000;

const HEADER_BUTTON = "flex items-center gap-1 rounded px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800";

const DOT: Record<Agent["status"], string> = {
  running: "bg-teal-400",
  idle: "bg-green-500",
  failed: "bg-red-500",
  interrupted: "bg-amber-400",
};

/** The groups of the work list, in the order they show; a piece of work that needs you is in progress. */
const GROUPS: Array<{ key: "progress" | "review" | "done"; stages: Array<WorkStage> }> = [
  { key: "progress", stages: ["needs-you", "working"] },
  { key: "review", stages: ["review"] },
  { key: "done", stages: ["done"] },
];

/** Usage in a few words: tokens under a subscription login, where the cost is only an estimate, otherwise the cost. */
function usageText(t: Translate, usage: UsageSum): string {
  const tokens = t("teams.usage.tokens", { input: compactTokens(usage.inputTokens), output: compactTokens(usage.outputTokens) });
  return usage.billing === "api" ? dollars(usage.costUsd) : tokens;
}

function Block({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside !== undefined && <span className="text-xs text-zinc-500">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** One period's usage: turns, tokens, and the cost with a word on whether it was paid or estimated. */
function UsageCell({ label, usage }: { label: string; usage: UsageSum }) {
  const t = useT();
  return (
    <div className="flex min-w-40 flex-1 flex-col gap-0.5 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
      <span className="text-[11px] text-zinc-500">{label}</span>
      {usage.turns === 0 ? (
        <span className="text-sm text-zinc-500">{t("teams.usage.none")}</span>
      ) : (
        <>
          <span className="text-sm font-medium">{t("teams.usage.tokens", { input: compactTokens(usage.inputTokens), output: compactTokens(usage.outputTokens) })}</span>
          <span className="text-[11px] text-zinc-500">
            {t(usage.turns === 1 ? "teams.usage.turns.one" : "teams.usage.turns.other", { count: usage.turns })} · {t("teams.usage.cached", { cached: compactTokens(usage.cacheReadTokens) })}
          </span>
          <span className="text-[11px] text-zinc-500">
            {usage.billing === "api" ? t("teams.usage.costPaid", { cost: dollars(usage.costUsd) }) : t(usage.billing === "mixed" ? "teams.usage.costMixed" : "teams.usage.costEstimate", { cost: dollars(usage.costUsd) })}
          </span>
        </>
      )}
    </div>
  );
}

/**
 * ### TeamTab
 *
 * One team on a page: what it is for and how it is set up, its work in three
 * groups (in progress, waiting for review, done), its notes (edited here),
 * and what it has used. From the header you give it work, pause it (it takes
 * no new work; what is in progress goes on), or stop every running turn of
 * its sessions at once. Its settings are changed in Settings.
 */
export function TeamTab({ teamId }: { teamId: string }) {
  const t = useT();
  const { relativeTime } = useFormat();
  const { agents, questions, openNewAgent } = useShell();
  const workbench = useWorkbenchActions();
  const now = useNow(CLOCK_TICK_MS);
  const teams = useTeams();
  const team = teams.data?.teams.find((candidate) => candidate.id === teamId);
  const waiting = useMemo(() => new Set(questions.filter((question) => question.status === "open").map((question) => question.agentId)), [questions]);
  const work = useMemo(() => assignmentsOf(teamId, agents), [teamId, agents]);
  const sessions = useMemo(() => teamSessions(teamId, agents), [teamId, agents]);
  const running = sessions.filter((agent) => agent.status === "running").length;
  const usage = useJson<TeamUsage>(`/api/teams/${teamId}/usage`, { keepPrevious: true });
  // A turn that ended has new usage to add; so has a session that came or went.
  const reloadUsage = usage.reload;
  useEffect(() => reloadUsage(), [reloadUsage, running, sessions.length]);

  if (teams.data === undefined) return <p className="p-6 text-sm text-zinc-500">{teams.error ?? t("teams.pane.reading")}</p>;
  if (team === undefined) return <p className="p-6 text-sm text-zinc-500">{t("teams.tab.missing")}</p>;

  const change = (patch: Partial<Pick<Team, "paused">>) =>
    void afterTeamChange(fetchJson<Team>(`/api/teams/${team.id}`, jsonRequest("PATCH", patch))).then((result) => reportFailure(t("teams.tab.changeFailed"), result));
  const stopAll = () => void fetchJson<{ stopped: number }>(`/api/teams/${team.id}/stop`, jsonRequest("POST", {})).then((result) => reportFailure(t("teams.tab.stopFailed"), result));
  const takesWork = assignRefusal(team) === undefined;
  const archived = team.archivedAt !== undefined;
  const meta = [
    leadLabel(team.lead),
    team.worktree ? t("teams.tab.meta.worktree") : undefined,
    team.allowGit ? t("teams.tab.meta.git") : undefined,
    team.mcp === undefined ? t("teams.tab.meta.mcpAll") : t("teams.tab.meta.mcp", { count: team.mcp.length }),
  ].filter(Boolean);

  function row(lead: Agent, stage: WorkStage) {
    const used = usage.data?.byWork[lead.id];
    const members = sessions.filter((agent) => agent.id !== lead.id && isUnder(agent, lead.id, agents)).length;
    const detail = [
      stage === "needs-you" ? t("sessions.status.needsYou") : undefined,
      lead.statusNote ?? leadLabel(lead),
      members > 0 ? t(members === 1 ? "teams.tab.members.one" : "teams.tab.members.other", { count: members }) : undefined,
      used === undefined ? undefined : usageText(t, used),
    ].filter(Boolean);
    return (
      <li key={lead.id} className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => workbench.open({ kind: "session", agentId: lead.id }, { preview: true })}
          onDoubleClick={() => workbench.open({ kind: "session", agentId: lead.id })}
          className={`flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-1.5 text-left ${ROW_HOVER} ${lead.archivedAt === undefined ? "" : "opacity-60"}`}
        >
          <span className={`mt-1.5 inline-block size-2 shrink-0 rounded-full ${stage === "needs-you" ? "bg-amber-400" : DOT[lead.status]} ${lead.status === "running" ? "animate-pulse" : ""}`} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <span className="truncate text-[13px]">{lead.name}</span>
              {lead.archivedAt !== undefined && <span className="shrink-0 rounded-full bg-zinc-200 px-1.5 text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">{t("teams.pane.archived")}</span>}
              <span className="ml-auto shrink-0 text-[11px] text-zinc-500">{relativeTime(lead.lastActivityAt, now)}</span>
            </span>
            <span className={`flex items-center gap-1 truncate text-[11px] ${stage === "needs-you" ? "text-amber-600 dark:text-amber-400" : "text-zinc-500"}`}>
              {lead.worktree?.state === "active" && <GitBranch size={10} aria-hidden className="shrink-0" />}
              <span className="truncate">{detail.join(" · ")}</span>
            </span>
          </span>
        </button>
        {stage === "review" && (
          <button type="button" className={`${HEADER_BUTTON} shrink-0 border border-zinc-300 dark:border-zinc-700`} onClick={() => workbench.open({ kind: "changes", agentId: lead.id })}>
            <FileDiff size={12} aria-hidden /> {t("teams.tab.review")}
          </button>
        )}
      </li>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 px-4 py-2 dark:border-zinc-800">
        <Users size={15} aria-hidden className="shrink-0 text-violet-600 dark:text-violet-300" />
        <h2 className="truncate font-semibold">{team.name}</h2>
        {archived ? (
          <span className="rounded-full bg-zinc-200 px-1.5 text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">{t("teams.pane.archived")}</span>
        ) : (
          team.paused && <span className="rounded-full bg-amber-100 px-1.5 text-[11px] text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">{t("teams.pane.paused")}</span>
        )}
        <span className="ml-auto flex flex-wrap gap-1">
          {takesWork && (
            <button type="button" className={HEADER_BUTTON} onClick={() => openNewAgent({ teamId: team.id })}>
              <Plus size={13} aria-hidden /> {t("teams.tab.giveWork")}
            </button>
          )}
          {!archived && (
            <button type="button" title={t(team.paused ? "teams.tab.resumeTitle" : "teams.tab.pauseTitle")} className={HEADER_BUTTON} onClick={() => change({ paused: !team.paused })}>
              {team.paused ? <CirclePlay size={13} aria-hidden /> : <CirclePause size={13} aria-hidden />} {t(team.paused ? "teams.tab.resume" : "teams.tab.pause")}
            </button>
          )}
          <button
            type="button"
            title={t("teams.tab.stopAllTitle")}
            disabled={running === 0}
            className="flex items-center gap-1 rounded border border-red-300 px-2 py-1 text-xs text-red-600 hover:bg-red-50 disabled:opacity-40 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950"
            onClick={stopAll}
          >
            <Square size={11} aria-hidden /> {running === 0 ? t("teams.tab.stopAll") : t("teams.tab.stopAllCount", { count: running })}
          </button>
          <button type="button" title={t("teams.pane.manageTitle")} className={HEADER_BUTTON} onClick={() => openSettingsPage("workspace/teams", () => workbench.open({ kind: "settings" }))}>
            <Settings size={13} aria-hidden /> {t("teams.tab.settings")}
          </button>
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-5">
          <section className="flex flex-col gap-1.5">
            <p className={`whitespace-pre-wrap text-sm ${team.charter === "" ? "text-zinc-500" : ""}`}>{team.charter === "" ? t("teams.tab.noCharter") : team.charter}</p>
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-500">
              <FolderOpen size={12} aria-hidden className="shrink-0" />
              <span className="break-all font-mono text-[11px]">{team.folder ?? t("settings.teams.anyFolder")}</span>
              <span>· {meta.join(" · ")}</span>
            </p>
          </section>

          <Block title={t("teams.tab.work")} aside={work.length === 0 ? undefined : t(work.length === 1 ? "teams.tab.workCount.one" : "teams.tab.workCount.other", { count: work.length })}>
            {work.length === 0 && <p className="text-xs text-zinc-500">{takesWork ? t("teams.pane.noWork") : t("teams.pane.noWorkClosed")}</p>}
            {GROUPS.map(({ key, stages }) => {
              const rows = work.map((lead) => ({ lead, stage: workStage(lead, agents, waiting) })).filter(({ stage }) => stages.includes(stage));
              if (rows.length === 0) return undefined;
              return (
                <div key={key} className="flex flex-col gap-0.5">
                  <h4 className="px-2 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                    {t(`teams.tab.stage.${key}`)} <span className="font-normal">{rows.length}</span>
                  </h4>
                  <ul>{rows.map(({ lead, stage }) => row(lead, stage))}</ul>
                </div>
              );
            })}
          </Block>

          <Block title={t("teams.tab.notes")} aside={t("teams.tab.notesHint")}>
            <TeamNotes team={team} />
          </Block>

          <Block title={t("teams.tab.usage")} aside={t("teams.usage.hint")}>
            {usage.data === undefined ? (
              <p className="text-xs text-zinc-500">{usage.error ?? t("ui.loading")}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <UsageCell label={t("teams.usage.recent", { days: USAGE_RECENT_DAYS })} usage={usage.data.recent} />
                <UsageCell label={t("teams.usage.total")} usage={usage.data.total} />
              </div>
            )}
          </Block>
        </div>
      </div>
    </div>
  );
}

/** Whether `agent` was created by `leadId`, directly or through its sub-agents. */
function isUnder(agent: Agent, leadId: string, agents: ReadonlyArray<Agent>): boolean {
  const byId = new Map(agents.map((a) => [a.id, a]));
  for (let parent = agent.parentId; parent !== undefined; parent = byId.get(parent)?.parentId) if (parent === leadId) return true;
  return false;
}
