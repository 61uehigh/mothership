"use client";

import type { Agent, AgentMessage, AgentQuestion } from "@/features/sessions/model/Agent";
import { ME_NODE, edgeTraffic, graphNodes, treeLayout, type GraphFlow, type GraphNode } from "@/features/sessions/model/GraphTree";
import type { NativeSubagent } from "@/features/sessions/model/Subagents";
import { CELL_WIDTH, GraphNodeView, nodeRadius, type NodeSubject } from "@/features/sessions/ui/graph/GraphNodeView";
import { GraphPackets, type Packet } from "@/features/sessions/ui/graph/GraphPackets";

const LEVEL_HEIGHT = 150;
/** Wide enough at the sides for the card a node shows on hover. */
const PADDING = 56;
/** The graph shrinks to fit the room it is given, but not below this, so names stay readable; past it the tab scrolls. */
const MIN_SCALE = 0.6;
/** How far down an edge its message counts sit: below the upper node's labels. */
const COUNT_AT = 0.72;
/** Room above the top row for the largest circle. */
const TOP = 32;

type Point = { x: number; y: number };

/**
 * ### GraphGroup
 *
 * A team as the graph draws it: sessions carry only the id, so whoever
 * renders the graph supplies the names.
 */
export type GraphGroup = { id: string; name: string };

/**
 * ### AgentGraph
 *
 * Agents as a tree of round nodes with you at the top: the hub (the
 * secretary) if there is one, then the teams, each team's leads, and their
 * sub-agents; sub-agents a provider ran on its own (`native`, e.g. Claude's
 * Agent tool) hang off the agent that ran them. An edge shows how many
 * messages crossed it each way and moves while the agent below it works;
 * `packets` travel along the edges from sender to receiver.
 */
export function AgentGraph({
  agents,
  groups,
  hubId,
  fitWidth,
  messages,
  questions,
  packets,
  now,
  native = {},
  onSelect,
  onSelectGroup,
  onPacketDone,
}: {
  agents: Array<Agent>;
  /** Teams to draw even without work, in order; an agent's team that is not listed is drawn unnamed. */
  groups: Array<GraphGroup>;
  /** The agent between you and the teams. */
  hubId?: string;
  /** The width in pixels the graph may take; a wider tree is drawn smaller to fit. Unset or 0 draws it full size. */
  fitWidth?: number;
  messages: Array<AgentMessage>;
  questions: Array<AgentQuestion>;
  /** Messages on their way, by node id (see `useGraphTraffic`). */
  packets: Array<Packet>;
  now: number;
  /** Provider sub-agents by the id of the agent that ran them. */
  native?: Record<string, Array<NativeSubagent>>;
  /** Opens an agent's session; a provider sub-agent opens the session that ran it. */
  onSelect: (id: string) => void;
  onSelectGroup: (id: string) => void;
  onPacketDone: (key: string) => void;
}) {
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  const natives = Object.entries(native).flatMap(([agentId, subs]) => subs.map((sub) => ({ agentId, sub })));
  const nativesById = new Map(natives.map(({ agentId, sub }) => [sub.id, { agentId, sub }]));
  const groupNames = new Map(groups.map((group) => [group.id, group.name]));
  const nodes = graphNodes({
    agents,
    groupIds: groups.map((group) => group.id),
    natives: natives.map(({ agentId, sub }) => ({ agentId, id: sub.id })),
    hubId,
  });
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const slots = treeLayout(nodes);
  const point = (id: string): Point | undefined => {
    const slot = slots.get(id);
    return slot === undefined
      ? undefined
      : {
          x: PADDING + (slot.column + 0.5) * CELL_WIDTH,
          y: PADDING + TOP + slot.depth * LEVEL_HEIGHT,
        };
  };
  const columns = Math.max(...[...slots.values()].map((slot) => slot.column), 0) + 1;
  const depth = Math.max(...[...slots.values()].map((slot) => slot.depth), 0) + 1;
  const width = PADDING * 2 + columns * CELL_WIDTH;
  const height = PADDING * 2 + TOP + depth * LEVEL_HEIGHT;

  const turns = new Map<string, number>();
  const queued = new Map<string, number>();
  const flows: Array<GraphFlow> = [];
  const waiting = new Set(questions.filter((q) => q.status === "open").map((q) => q.agentId));
  for (const message of messages) {
    if (message.deliveredAt === undefined) queued.set(message.agentId, (queued.get(message.agentId) ?? 0) + 1);
    else turns.set(message.agentId, (turns.get(message.agentId) ?? 0) + 1);
    flows.push({
      from: message.senderId ?? ME_NODE,
      to: message.agentId,
      text: message.text,
    });
  }
  const traffic = edgeTraffic(nodes, flows);
  const workCount = new Map<string, number>();
  for (const node of nodes) {
    if (node.kind === "agent" && node.parentId !== undefined && nodesById.get(node.parentId)?.kind === "group") {
      workCount.set(node.parentId, (workCount.get(node.parentId) ?? 0) + 1);
    }
  }

  const subject = (node: GraphNode): NodeSubject | undefined => {
    switch (node.kind) {
      case "me":
        return { kind: "me" };
      case "group":
        return {
          kind: "group",
          name: groupNames.get(node.ref),
          work: workCount.get(node.id) ?? 0,
        };
      case "native": {
        const found = nativesById.get(node.ref);
        return found === undefined ? undefined : { kind: "native", sub: found.sub };
      }
      default: {
        const agent = agentsById.get(node.ref);
        if (agent === undefined) return undefined;
        const lead = node.kind === "hub" || nodesById.get(node.parentId ?? "")?.kind !== "agent";
        return {
          kind: node.kind === "hub" ? "hub" : lead ? "lead" : "sub",
          agent,
          turns: turns.get(agent.id) ?? 0,
          queued: queued.get(agent.id) ?? 0,
          waiting: waiting.has(agent.id),
        };
      }
    }
  };
  const drawn = nodes.flatMap((node) => {
    const at = point(node.id);
    const what = subject(node);
    return at === undefined || what === undefined ? [] : [{ node, at, what }];
  });
  const drawnById = new Map(drawn.map((entry) => [entry.node.id, entry]));
  const edges = drawn.flatMap((child) => {
    const parent = child.node.parentId === undefined ? undefined : drawnById.get(child.node.parentId);
    return parent === undefined ? [] : [{ child, parent }];
  });
  const working = (what: NodeSubject) => (what.kind === "native" ? what.sub.status === "running" : "agent" in what && what.agent.status === "running");

  const select = (node: GraphNode) => {
    if (node.kind === "group") onSelectGroup(node.ref);
    else if (node.kind === "native") onSelect(nativesById.get(node.ref)?.agentId ?? node.ref);
    else if (node.kind !== "me") onSelect(node.ref);
  };

  const scale = fitWidth === undefined || fitWidth <= 0 ? 1 : Math.min(1, Math.max(MIN_SCALE, fitWidth / width));
  return (
    <div className="mx-auto" style={{ width: width * scale, height: height * scale }}>
      <div
        className="relative origin-top-left"
        style={{
          width,
          height,
          transform: scale === 1 ? undefined : `scale(${scale})`,
        }}
      >
        <svg className="pointer-events-none absolute inset-0" width={width} height={height} aria-hidden>
          {edges.map(({ child, parent }) => {
            const crossed = traffic.get(child.node.id);
            const busy = working(child.what);
            return (
              <line
                key={child.node.id}
                x1={parent.at.x}
                y1={parent.at.y + nodeRadius(parent.what)}
                x2={child.at.x}
                y2={child.at.y - nodeRadius(child.what)}
                strokeWidth={crossed === undefined && !busy ? 1.25 : 2}
                strokeDasharray={child.node.kind === "native" && !busy ? "2 4" : undefined}
                className={
                  busy
                    ? "graph-edge-flow stroke-teal-500 dark:stroke-teal-400"
                    : crossed === undefined
                      ? "stroke-zinc-300 dark:stroke-zinc-700"
                      : "stroke-violet-400/80 dark:stroke-violet-400/70"
                }
              />
            );
          })}
        </svg>
        {edges.map(({ child, parent }) => {
          const crossed = traffic.get(child.node.id);
          if (crossed === undefined) return undefined;
          const title = [crossed.lastDown === undefined ? undefined : `↓ ${crossed.lastDown}`, crossed.lastUp === undefined ? undefined : `↑ ${crossed.lastUp}`]
            .filter((line) => line !== undefined)
            .join("\n\n");
          return (
            <span
              key={`traffic-${child.node.id}`}
              title={title}
              className="absolute z-10 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-zinc-200 bg-white px-1.5 font-mono text-[10px] leading-4 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
              style={{
                left: parent.at.x + (child.at.x - parent.at.x) * COUNT_AT,
                top: parent.at.y + nodeRadius(parent.what) + (child.at.y - nodeRadius(child.what) - parent.at.y - nodeRadius(parent.what)) * COUNT_AT,
              }}
            >
              {crossed.down > 0 && <span className="text-violet-600 dark:text-violet-300">↓{crossed.down}</span>}
              {crossed.down > 0 && crossed.up > 0 && " "}
              {crossed.up > 0 && <span className="text-emerald-600 dark:text-emerald-300">↑{crossed.up}</span>}
            </span>
          );
        })}
        {drawn.map(({ node, at, what }) => (
          <GraphNodeView key={node.id} subject={what} x={at.x} y={at.y} now={now} onSelect={node.kind === "me" ? undefined : () => select(node)} />
        ))}
        <GraphPackets packets={packets} nodes={nodes} point={point} onDone={onPacketDone} />
      </div>
    </div>
  );
}
