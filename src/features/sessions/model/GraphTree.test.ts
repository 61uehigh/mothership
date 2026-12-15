import { describe, expect, it } from "vitest";
import { ME_NODE, edgeTraffic, graphNodes, groupNodeId, nativeNodeId, treeLayout, treePath } from "@/features/sessions/model/GraphTree";

const agent = (id: string, parentId: string | undefined = undefined, teamId: string | undefined = undefined) => ({ id, parentId, teamId });
const parentOf = (nodes: ReturnType<typeof graphNodes>, id: string) => nodes.find((node) => node.id === id)?.parentId;

describe("graphNodes", () => {
  it("hangs a team's lead off its team, sub-agents off their lead, and a lead of no team off you", () => {
    const nodes = graphNodes({ agents: [agent("lead", undefined, "t1"), agent("sub", "lead"), agent("solo")], groupIds: ["t1", "t2"] });
    expect(nodes.map((node) => node.id)).toEqual([ME_NODE, groupNodeId("t1"), groupNodeId("t2"), "lead", "sub", "solo"]);
    expect(parentOf(nodes, groupNodeId("t1"))).toBe(ME_NODE);
    expect(parentOf(nodes, "lead")).toBe(groupNodeId("t1"));
    expect(parentOf(nodes, "sub")).toBe("lead");
    expect(parentOf(nodes, "solo")).toBe(ME_NODE);
  });

  it("puts the hub between you and the teams, and leaves a lead of no team with you", () => {
    const nodes = graphNodes({ agents: [agent("hub"), agent("lead", undefined, "t1"), agent("solo")], groupIds: ["t1"], hubId: "hub" });
    expect(nodes.find((node) => node.id === "hub")).toMatchObject({ kind: "hub", parentId: ME_NODE });
    expect(parentOf(nodes, groupNodeId("t1"))).toBe("hub");
    expect(parentOf(nodes, "solo")).toBe(ME_NODE);
  });

  it("ignores a hub that is not shown and draws a team it was not told about", () => {
    const nodes = graphNodes({ agents: [agent("lead", undefined, "gone")], groupIds: [], hubId: "hub" });
    expect(nodes.map((node) => node.id)).toEqual([ME_NODE, groupNodeId("gone"), "lead"]);
    expect(parentOf(nodes, groupNodeId("gone"))).toBe(ME_NODE);
  });

  it("hangs an agent whose creator is hidden off you, and drops a provider sub-agent whose agent is hidden", () => {
    const nodes = graphNodes({
      agents: [agent("orphan", "hidden")],
      groupIds: [],
      natives: [
        { agentId: "orphan", id: "n1" },
        { agentId: "hidden", id: "n2" },
      ],
    });
    expect(parentOf(nodes, "orphan")).toBe(ME_NODE);
    expect(nodes.map((node) => node.id)).toEqual([ME_NODE, "orphan", nativeNodeId("n1")]);
  });
});

const TREE = [
  { id: "me", parentId: undefined },
  { id: "team", parentId: "me" },
  { id: "lead", parentId: "team" },
  { id: "a", parentId: "lead" },
  { id: "b", parentId: "lead" },
  { id: "solo", parentId: "me" },
];

describe("treeLayout", () => {
  it("gives leaves consecutive columns and centres a parent over its children", () => {
    const slots = treeLayout(TREE);
    expect(slots.get("a")).toEqual({ column: 0, depth: 3 });
    expect(slots.get("b")).toEqual({ column: 1, depth: 3 });
    expect(slots.get("lead")).toEqual({ column: 0.5, depth: 2 });
    expect(slots.get("solo")).toEqual({ column: 2, depth: 1 });
    expect(slots.get("me")).toEqual({ column: 1.25, depth: 0 });
  });
});

describe("treePath", () => {
  it("goes up to the nearest shared node and down again", () => {
    expect(treePath(TREE, "a", "b")).toEqual(["a", "lead", "b"]);
    expect(treePath(TREE, "me", "lead")).toEqual(["me", "team", "lead"]);
    expect(treePath(TREE, "b", "solo")).toEqual(["b", "lead", "team", "me", "solo"]);
    expect(treePath(TREE, "lead", "lead")).toEqual(["lead"]);
  });

  it("is undefined when an end is not drawn", () => {
    expect(treePath(TREE, "a", "nobody")).toBeUndefined();
  });
});

describe("edgeTraffic", () => {
  it("counts a flow on every edge it crosses, each in its direction", () => {
    const traffic = edgeTraffic(TREE, [
      { from: "me", to: "lead", text: "do it" },
      { from: "lead", to: "a", text: "part one" },
      { from: "a", to: "lead", text: "done" },
      { from: "a", to: "b", text: "fyi" },
    ]);
    expect(traffic.get("team")).toEqual({ down: 1, up: 0, lastDown: "do it", lastUp: undefined });
    expect(traffic.get("lead")).toEqual({ down: 1, up: 0, lastDown: "do it", lastUp: undefined });
    expect(traffic.get("a")).toEqual({ down: 1, up: 2, lastDown: "part one", lastUp: "fyi" });
    expect(traffic.get("b")).toEqual({ down: 1, up: 0, lastDown: "fyi", lastUp: undefined });
    expect(traffic.has("solo")).toBe(false);
  });
});
