import type { Agent, TurnUsageRecord } from "@/features/sessions/model/Agent";
import { teamOf } from "@/features/sessions/model/Family";
import type { Team } from "@/features/teams/model/Team";

/**
 * ### isAssignment
 *
 * Whether a session is a piece of some team's work: a session at the top of
 * its family (no parent) that carries a team id. A team's sub-agents are not
 * assignments; they are found under their lead.
 */
export function isAssignment(agent: Pick<Agent, "parentId" | "teamId">): boolean {
  return agent.parentId === undefined && agent.teamId !== undefined;
}

/**
 * ### assignmentsOf
 *
 * There is no separate record of a team's work: its assignments are the lead
 * sessions that carry its id.
 *
 * @returns The team's assignments, archived ones included, latest activity first.
 */
export function assignmentsOf(teamId: string, agents: ReadonlyArray<Agent>): Array<Agent> {
  return agents.filter((agent) => isAssignment(agent) && agent.teamId === teamId).sort((a, b) => b.lastActivityAt - a.lastActivityAt);
}

/**
 * ### AssignmentState
 *
 * Where one piece of work stands, counting its lead and everything the lead
 * created. The first that applies:
 * - `needs-you`: one of them has an open question or approval.
 * - `working`: one of them is in a turn.
 * - `quiet`: neither (finished, waiting for your next message, stopped, or failed).
 */
export type AssignmentState = "needs-you" | "working" | "quiet";

/**
 * ### assignmentState
 *
 * @param waiting - The ids of the agents with an open question or approval.
 * @returns See {@link AssignmentState}.
 */
export function assignmentState(lead: Agent, agents: ReadonlyArray<Agent>, waiting: ReadonlySet<string>): AssignmentState {
  const family = [lead, ...teamOf(lead, [...agents]).map((member) => member.agent)];
  if (family.some((agent) => waiting.has(agent.id))) return "needs-you";
  return family.some((agent) => agent.status === "running") ? "working" : "quiet";
}

/**
 * ### TeamSummary
 *
 * A team's work at a glance, counted in pieces of work (not agents): how
 * many are working, how many wait for you, and how many there are in all.
 * Archived work is not counted.
 */
export type TeamSummary = { working: number; needsYou: number; total: number };

/**
 * ### teamSummary
 *
 * @param waiting - The ids of the agents with an open question or approval.
 * @returns See {@link TeamSummary}; a piece of work that both works and waits for you counts as waiting.
 */
export function teamSummary(teamId: string, agents: ReadonlyArray<Agent>, waiting: ReadonlySet<string>): TeamSummary {
  const summary: TeamSummary = { working: 0, needsYou: 0, total: 0 };
  for (const lead of assignmentsOf(teamId, agents)) {
    if (lead.archivedAt !== undefined) continue;
    summary.total += 1;
    const state = assignmentState(lead, agents, waiting);
    if (state === "needs-you") summary.needsYou += 1;
    else if (state === "working") summary.working += 1;
  }
  return summary;
}

/**
 * ### TeamGroup
 *
 * One row of the Teams section with the work under it. `team` is `undefined`
 * for work whose team is no longer in `teams.json` (the file was edited or
 * replaced), so that work stays reachable.
 */
export type TeamGroup = { teamId: string; team: Team | undefined; assignments: Array<Agent> };

/**
 * ### teamGroups
 *
 * What the Teams section lists: every team in use, oldest first, then
 * archived teams and unknown team ids that still have work in the list.
 * Archived work is left out; an archived team with no other work is too.
 */
export function teamGroups(teams: ReadonlyArray<Team>, agents: ReadonlyArray<Agent>): Array<TeamGroup> {
  const live = (teamId: string) => assignmentsOf(teamId, agents).filter((agent) => agent.archivedAt === undefined);
  const byAge = [...teams].sort((a, b) => a.createdAt - b.createdAt);
  const groups: Array<TeamGroup> = byAge.filter((team) => team.archivedAt === undefined).map((team) => ({ teamId: team.id, team, assignments: live(team.id) }));
  for (const team of byAge) {
    if (team.archivedAt === undefined) continue;
    const assignments = live(team.id);
    if (assignments.length > 0) groups.push({ teamId: team.id, team, assignments });
  }
  const known = new Set(teams.map((team) => team.id));
  const unknown = new Set(agents.flatMap((agent) => (isAssignment(agent) && agent.teamId !== undefined && !known.has(agent.teamId) ? [agent.teamId] : [])));
  for (const teamId of unknown) {
    const assignments = live(teamId);
    if (assignments.length > 0) groups.push({ teamId, team: undefined, assignments });
  }
  return groups;
}

/**
 * ### teamSessions
 *
 * @returns Every session working for the team: the leads of its pieces of
 *   work and the sub-agents under them, archived ones included.
 */
export function teamSessions(teamId: string, agents: ReadonlyArray<Agent>): Array<Agent> {
  return assignmentsOf(teamId, agents).flatMap((lead) => [lead, ...teamOf(lead, [...agents]).map((member) => member.agent)]);
}

/**
 * ### WorkStage
 *
 * Where a piece of a team's work stands, as the team's tab groups it:
 * - `needs-you`, `working`: in progress (see {@link assignmentState}).
 * - `review`: nobody is working on it and its worktree still holds changes to
 *   review, then merge or discard.
 * - `done`: nothing left to do, whether it finished, failed, or was stopped;
 *   archived work is always here.
 */
export type WorkStage = "needs-you" | "working" | "review" | "done";

/**
 * ### workStage
 *
 * @param waiting - Ids of the agents with an open question for you.
 * @returns The stage of the piece of work `lead` leads.
 */
export function workStage(lead: Agent, agents: ReadonlyArray<Agent>, waiting: ReadonlySet<string>): WorkStage {
  if (lead.archivedAt !== undefined) return "done";
  const state = assignmentState(lead, agents, waiting);
  if (state !== "quiet") return state;
  return lead.worktree?.state === "active" ? "review" : "done";
}

/**
 * ### UsageSum
 *
 * Usage added up over some turns. `costUsd` is at API prices; `billing` says
 * whether that was what you paid (`api`), an estimate under a subscription
 * login (`subscription`), or some of each (`mixed`).
 */
export type UsageSum = {
  turns: number;
  /** Fresh input, cache writes included. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  billing: "api" | "subscription" | "mixed" | undefined;
};

/**
 * ### TeamUsage
 *
 * What `GET /api/teams/[id]/usage` answers: the team's usage in the last
 * {@link USAGE_RECENT_DAYS} days and ever, and each piece of work's by its
 * lead's id. Turns whose usage the provider did not report are not counted,
 * and deleted sessions' turns are gone.
 */
export type TeamUsage = { recent: UsageSum; total: UsageSum; byWork: Record<string, UsageSum> };

/**
 * ### USAGE_RECENT_DAYS
 *
 * How many days back a team's "recent" usage goes.
 */
export const USAGE_RECENT_DAYS = 7;

const DAY_MS = 86_400_000;

function sum(records: ReadonlyArray<TurnUsageRecord>): UsageSum {
  const total: UsageSum = { turns: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0, billing: undefined };
  for (const { usage } of records) {
    total.turns += 1;
    total.inputTokens += usage.inputTokens + usage.cacheWriteTokens;
    total.outputTokens += usage.outputTokens;
    total.cacheReadTokens += usage.cacheReadTokens;
    total.costUsd += usage.costUsd;
    total.billing = total.billing === undefined || total.billing === usage.billing ? usage.billing : "mixed";
  }
  return total;
}

/**
 * ### teamUsage
 *
 * @param records - The finished turns of the team's sessions (see {@link teamSessions}).
 * @param now - Epoch milliseconds; "recent" counts back from it.
 * @returns The team's usage; a sub-agent's turns count toward the piece of work it belongs to.
 */
export function teamUsage(teamId: string, agents: ReadonlyArray<Agent>, records: ReadonlyArray<TurnUsageRecord>, now: number): TeamUsage {
  const workOf = new Map<string, string>();
  for (const lead of assignmentsOf(teamId, agents)) {
    workOf.set(lead.id, lead.id);
    for (const member of teamOf(lead, [...agents])) workOf.set(member.agent.id, lead.id);
  }
  const mine = records.filter((record) => workOf.has(record.agentId));
  const byWork: Record<string, UsageSum> = {};
  for (const leadId of new Set(workOf.values())) {
    const turns = mine.filter((record) => workOf.get(record.agentId) === leadId);
    if (turns.length > 0) byWork[leadId] = sum(turns);
  }
  return { recent: sum(mine.filter((record) => record.endedAt >= now - USAGE_RECENT_DAYS * DAY_MS)), total: sum(mine), byWork };
}
