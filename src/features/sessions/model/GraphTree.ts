import type { Agent } from "@/features/sessions/model/Agent";

/**
 * ### ME_NODE
 *
 * Node id of the human at the top of the agent graph; never an agent id.
 */
export const ME_NODE = "me";

/**
 * ### groupNodeId
 *
 * @returns The node id of a group (a team); prefixed so it never collides with an agent id.
 */
export const groupNodeId = (groupId: string) => `group:${groupId}`;

/**
 * ### nativeNodeId
 *
 * @returns The node id of a sub-agent a provider ran on its own; prefixed like {@link groupNodeId}.
 */
export const nativeNodeId = (id: string) => `native:${id}`;

/**
 * ### GraphNode
 *
 * One node of the agent graph, a tree with you at the top.
 * - `me`: you.
 * - `hub`: the one session that stands between you and the groups (the secretary).
 * - `group`: a team; `ref` is its id.
 * - `agent`: a session; `ref` is the agent's id.
 * - `native`: a sub-agent a provider ran on its own; `ref` is its id and its parent is the agent that ran it.
 */
export type GraphNode = {
  id: string;
  kind: "me" | "hub" | "group" | "agent" | "native";
  /** The id of what the node stands for; the node id itself for `me`. */
  ref: string;
  /** `undefined` only for `me`. */
  parentId: string | undefined;
};

/**
 * ### graphNodes
 *
 * The agent graph as a tree: you, then the hub if there is one, then the
 * groups, then each group's leads with their sub-agents below them. A lead of
 * no group hangs off you, and so does an agent whose creator is not shown.
 *
 * @param groupIds - Groups to show even without work, in the order to draw them. A group id an agent
 *   carries that is not listed still gets a node, after these.
 * @param natives - Provider sub-agents with the agent that ran them; one whose agent is not shown is left out.
 * @param hubId - The agent between you and the groups; ignored when it is not among `agents`.
 * @returns The nodes, parents before children, siblings in drawing order.
 */
export function graphNodes({
  agents,
  groupIds,
  natives = [],
  hubId,
}: {
  agents: Array<Pick<Agent, "id" | "parentId" | "teamId">>;
  groupIds: Array<string>;
  natives?: Array<{ agentId: string; id: string }>;
  hubId?: string;
}): Array<GraphNode> {
  const shown = new Set(agents.map((agent) => agent.id));
  const hub = hubId !== undefined && shown.has(hubId) ? hubId : undefined;
  const isRoot = (agent: Pick<Agent, "parentId">) => agent.parentId === undefined || !shown.has(agent.parentId);
  const carried = agents.filter((agent) => isRoot(agent) && agent.teamId !== undefined).map((agent) => agent.teamId as string);

  const nodes: Array<GraphNode> = [{ id: ME_NODE, kind: "me", ref: ME_NODE, parentId: undefined }];
  if (hub !== undefined) nodes.push({ id: hub, kind: "hub", ref: hub, parentId: ME_NODE });
  for (const groupId of new Set([...groupIds, ...carried])) {
    nodes.push({ id: groupNodeId(groupId), kind: "group", ref: groupId, parentId: hub ?? ME_NODE });
  }
  for (const agent of agents) {
    if (agent.id === hub) continue;
    const parentId = !isRoot(agent) ? agent.parentId : agent.teamId !== undefined ? groupNodeId(agent.teamId) : ME_NODE;
    nodes.push({ id: agent.id, kind: "agent", ref: agent.id, parentId });
  }
  for (const native of natives) {
    if (shown.has(native.agentId)) nodes.push({ id: nativeNodeId(native.id), kind: "native", ref: native.id, parentId: native.agentId });
  }
  return nodes;
}

/**
 * ### TreeSlot
 *
 * Where a node sits in the drawn tree, in grid units: `column` counts leaf
 * widths from the left (a parent sits halfway between its outermost
 * children, so it may be fractional) and `depth` counts levels from the top.
 */
export type TreeSlot = { column: number; depth: number };

/**
 * ### treeLayout
 *
 * A tidy top-down tree: leaves take consecutive columns in drawing order, a
 * parent sits over the middle of its first and last child, and depth sets the row.
 *
 * @param nodes - Parents before children; a node whose parent is missing is drawn as a root.
 */
export function treeLayout(nodes: Array<Pick<GraphNode, "id" | "parentId">>): Map<string, TreeSlot> {
  const ids = new Set(nodes.map((node) => node.id));
  const children = new Map<string | undefined, Array<string>>();
  for (const node of nodes) {
    const parent = node.parentId !== undefined && ids.has(node.parentId) ? node.parentId : undefined;
    children.set(parent, [...(children.get(parent) ?? []), node.id]);
  }
  const slots = new Map<string, TreeSlot>();
  let nextLeaf = 0;
  const place = (id: string, depth: number): number => {
    const kids = (children.get(id) ?? []).map((kid) => place(kid, depth + 1));
    const column = kids.length === 0 ? nextLeaf++ : (kids[0] + kids[kids.length - 1]) / 2;
    slots.set(id, { column, depth });
    return column;
  };
  for (const root of children.get(undefined) ?? []) place(root, 0);
  return slots;
}

/**
 * ### treePath
 *
 * The way a message travels in the drawn tree: up from the sender to the
 * nearest node above both, then down to the receiver. Two agents under the
 * same lead talk through that lead's node; you reach a team's lead through the team.
 *
 * @returns Node ids from `from` to `to`, both included; `undefined` when either is not drawn or they share no root.
 */
export function treePath(nodes: Array<Pick<GraphNode, "id" | "parentId">>, from: string, to: string): Array<string> | undefined {
  const parents = new Map(nodes.map((node) => [node.id, node.parentId]));
  const chain = (id: string) => {
    const ids: Array<string> = [];
    for (let at: string | undefined = id; at !== undefined && parents.has(at) && !ids.includes(at); at = parents.get(at)) ids.push(at);
    return ids;
  };
  const up = chain(from);
  const down = chain(to);
  if (up.length === 0 || down.length === 0) return undefined;
  const meet = up.findIndex((id) => down.includes(id));
  if (meet === -1) return undefined;
  return [...up.slice(0, meet + 1), ...down.slice(0, down.indexOf(up[meet])).reverse()];
}

/**
 * ### GraphFlow
 *
 * Something one node said to another, by node id.
 */
export type GraphFlow = { from: string; to: string; text: string };

/**
 * ### EdgeTraffic
 *
 * What crossed one edge (a node and its parent): how many flows went down to
 * the node's side and how many came up from it, with the latest text each way.
 */
export type EdgeTraffic = { down: number; up: number; lastDown: string | undefined; lastUp: string | undefined };

/**
 * ### edgeTraffic
 *
 * Counts each flow on every edge of its {@link treePath}, so an edge shows
 * all the talk that passes over it, not only between its two ends.
 *
 * @param flows - Oldest first; the last one each way gives `lastDown` and `lastUp`.
 * @returns Traffic by the id of the edge's lower node; edges nothing crossed are left out.
 */
export function edgeTraffic(nodes: Array<Pick<GraphNode, "id" | "parentId">>, flows: Array<GraphFlow>): Map<string, EdgeTraffic> {
  const parents = new Map(nodes.map((node) => [node.id, node.parentId]));
  const traffic = new Map<string, EdgeTraffic>();
  const edge = (id: string) => {
    const found = traffic.get(id) ?? { down: 0, up: 0, lastDown: undefined, lastUp: undefined };
    traffic.set(id, found);
    return found;
  };
  for (const flow of flows) {
    const path = treePath(nodes, flow.from, flow.to) ?? [];
    for (let i = 0; i + 1 < path.length; i++) {
      if (parents.get(path[i]) === path[i + 1]) {
        const crossed = edge(path[i]);
        crossed.up += 1;
        crossed.lastUp = flow.text;
      } else {
        const crossed = edge(path[i + 1]);
        crossed.down += 1;
        crossed.lastDown = flow.text;
      }
    }
  }
  return traffic;
}
