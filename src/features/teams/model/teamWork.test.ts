import { describe, expect, it } from "vitest";
import type { Agent } from "@/features/sessions/model/Agent";
import type { Team } from "@/features/teams/model/Team";
import { assignmentsOf, teamGroups, teamSummary } from "@/features/teams/model/teamWork";

function agent(id: string, patch: Partial<Agent> = {}): Agent {
  return {
    id,
    name: id,
    role: undefined,
    provider: "claude",
    model: undefined,
    effort: undefined,
    parentId: undefined,
    status: "idle",
    sessionRef: undefined,
    workingDirectory: "/tmp",
    mcp: undefined,
    createdAt: 0,
    lastActivityAt: 0,
    statusNote: undefined,
    links: [],
    worktree: undefined,
    compareGroup: undefined,
    archivedAt: undefined,
    allowGit: false,
    stoppedByRestart: false,
    suggestion: undefined,
    origin: undefined,
    teamId: undefined,
    ...patch,
  };
}

function team(id: string, patch: Partial<Team> = {}): Team {
  return {
    id,
    name: id,
    charter: "",
    folder: "/tmp",
    lead: { provider: "claude", model: undefined, effort: undefined },
    mcp: undefined,
    worktree: false,
    allowGit: false,
    notes: [],
    paused: false,
    createdAt: 0,
    archivedAt: undefined,
    ...patch,
  };
}

const none = new Set<string>();

describe("assignmentsOf", () => {
  it("takes only top-level sessions of that team, latest activity first", () => {
    const agents = [
      agent("old", { teamId: "t", lastActivityAt: 1 }),
      agent("new", { teamId: "t", lastActivityAt: 2 }),
      agent("member", { parentId: "old" }),
      agent("other-team", { teamId: "u" }),
      agent("no-team"),
    ];
    expect(assignmentsOf("t", agents).map((a) => a.id)).toEqual(["new", "old"]);
  });
});

describe("teamSummary", () => {
  it("counts pieces of work, not agents: a lead with two busy sub-agents is one working", () => {
    const agents = [agent("lead", { teamId: "t" }), agent("a", { parentId: "lead", status: "running" }), agent("b", { parentId: "lead", status: "running" })];
    expect(teamSummary("t", agents, none)).toEqual({ working: 1, needsYou: 0, total: 1 });
  });

  it("counts work as waiting for you when a sub-agent below its lead asked, even while others work", () => {
    const agents = [agent("lead", { teamId: "t", status: "running" }), agent("a", { parentId: "lead" }), agent("deep", { parentId: "a" })];
    expect(teamSummary("t", agents, new Set(["deep"]))).toEqual({ working: 0, needsYou: 1, total: 1 });
  });

  it("leaves out archived work and other teams' work", () => {
    const agents = [
      agent("done", { teamId: "t", archivedAt: 5, status: "running" }),
      agent("quiet", { teamId: "t" }),
      agent("elsewhere", { teamId: "u", status: "running" }),
    ];
    expect(teamSummary("t", agents, none)).toEqual({ working: 0, needsYou: 0, total: 1 });
  });
});

describe("teamGroups", () => {
  it("lists a team in use even with no work, oldest team first", () => {
    const groups = teamGroups([team("b", { createdAt: 2 }), team("a", { createdAt: 1 })], []);
    expect(groups.map((g) => [g.teamId, g.assignments.length])).toEqual([
      ["a", 0],
      ["b", 0],
    ]);
  });

  it("keeps an archived team only while it still has work in the list", () => {
    const teams = [team("gone", { archivedAt: 1 }), team("busy", { archivedAt: 1 })];
    const agents = [agent("w", { teamId: "busy" }), agent("archived-work", { teamId: "gone", archivedAt: 3 })];
    expect(teamGroups(teams, agents).map((g) => g.teamId)).toEqual(["busy"]);
  });

  it("keeps work reachable when its team is no longer saved", () => {
    const groups = teamGroups([team("a")], [agent("orphan", { teamId: "lost" })]);
    expect(groups.map((g) => [g.teamId, g.team?.id, g.assignments.map((a) => a.id)])).toEqual([
      ["a", "a", []],
      ["lost", undefined, ["orphan"]],
    ]);
  });
});
