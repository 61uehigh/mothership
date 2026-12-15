import { describe, expect, it } from "vitest";
import type { Agent } from "@/features/sessions/model/Agent";
import type { Team } from "@/features/teams/model/Team";
import type { UsageTotals } from "@/features/sessions/model/AgentEvents";
import { assignmentsOf, teamGroups, teamSessions, teamSummary, teamUsage, USAGE_RECENT_DAYS, workStage } from "@/features/teams/model/teamWork";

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

describe("workStage", () => {
  const worktree = (state: "active" | "merged") => ({ path: "/w", repo: "/r", branch: "b", baseBranch: "main", baseCommit: "c0", state });

  it("is in progress while the lead or anyone under it works or waits for you, a question coming first", () => {
    const agents = [agent("lead", { teamId: "t" }), agent("worker", { parentId: "lead", status: "running" })];
    expect(workStage(agents[0], agents, new Set())).toBe("working");
    expect(workStage(agents[0], agents, new Set(["worker"]))).toBe("needs-you");
  });

  it("waits for review once nobody works and its worktree still holds the changes", () => {
    const lead = agent("lead", { teamId: "t", worktree: worktree("active") });
    expect(workStage(lead, [lead], new Set())).toBe("review");
  });

  it("is done with no worktree left to review: none at all, or one already merged", () => {
    const plain = agent("plain", { teamId: "t" });
    const merged = agent("merged", { teamId: "t", worktree: worktree("merged") });
    expect(workStage(plain, [plain], new Set())).toBe("done");
    expect(workStage(merged, [merged], new Set())).toBe("done");
  });

  it("is done once archived, even with an unmerged worktree", () => {
    const lead = agent("lead", { teamId: "t", archivedAt: 5, worktree: worktree("active") });
    expect(workStage(lead, [lead], new Set())).toBe("done");
  });
});

describe("teamUsage", () => {
  const DAY = 86_400_000;
  const now = 100 * DAY;
  const used = (inputTokens: number, costUsd: number, billing: UsageTotals["billing"] = "subscription"): UsageTotals => ({ inputTokens, outputTokens: 1, cacheReadTokens: 2, cacheWriteTokens: 10, costUsd, billing });
  const agents = [
    agent("lead", { teamId: "t" }),
    agent("worker", { parentId: "lead" }),
    agent("deep", { parentId: "worker" }),
    agent("other-lead", { teamId: "t", archivedAt: 1 }),
    agent("elsewhere", { teamId: "u" }),
    agent("solo"),
  ];

  it("lists the team's leads and everyone under them, archived work included, and nobody else", () => {
    expect(teamSessions("t", agents).map((a) => a.id).sort()).toEqual(["deep", "lead", "other-lead", "worker"]);
  });

  it("counts sub-agents' turns toward their piece of work, and leaves other teams' turns out", () => {
    const usage = teamUsage(
      "t",
      agents,
      [
        { agentId: "lead", usage: used(100, 1), endedAt: now },
        { agentId: "deep", usage: used(50, 0.5), endedAt: now },
        { agentId: "other-lead", usage: used(7, 0.25), endedAt: now },
        { agentId: "elsewhere", usage: used(1000, 9), endedAt: now },
        { agentId: "solo", usage: used(1000, 9), endedAt: now },
      ],
      now,
    );
    // Cache writes are input you paid for, so they count as input.
    expect(usage.byWork.lead).toMatchObject({ turns: 2, inputTokens: 170, costUsd: 1.5 });
    expect(usage.byWork["other-lead"]).toMatchObject({ turns: 1, inputTokens: 17 });
    expect(usage.total).toMatchObject({ turns: 3, costUsd: 1.75, outputTokens: 3, cacheReadTokens: 6 });
  });

  it("counts as recent only the turns of the last days", () => {
    const usage = teamUsage(
      "t",
      agents,
      [
        { agentId: "lead", usage: used(100, 1), endedAt: now - USAGE_RECENT_DAYS * DAY },
        { agentId: "lead", usage: used(100, 2), endedAt: now - USAGE_RECENT_DAYS * DAY - 1 },
      ],
      now,
    );
    expect(usage.recent).toMatchObject({ turns: 1, costUsd: 1 });
    expect(usage.total).toMatchObject({ turns: 2, costUsd: 3 });
  });

  it("says how the turns were paid for: one way, or mixed", () => {
    const one = teamUsage("t", agents, [{ agentId: "lead", usage: used(1, 1, "api"), endedAt: now }], now);
    const both = teamUsage("t", agents, [{ agentId: "lead", usage: used(1, 1, "api"), endedAt: now }, { agentId: "worker", usage: used(1, 1), endedAt: now }], now);
    expect(one.total.billing).toBe("api");
    expect(both.total.billing).toBe("mixed");
    expect(teamUsage("t", agents, [], now).total).toMatchObject({ turns: 0, billing: undefined });
  });
});
