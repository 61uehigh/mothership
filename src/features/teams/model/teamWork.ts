import type { Agent } from "@/features/sessions/model/Agent";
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
