"use client";

import type { ReactNode } from "react";
import { Bot, CircleQuestionMark, Headset, Sparkles, UserRound, Users } from "lucide-react";
import type { Agent } from "@/features/sessions/model/Agent";
import type { AgentKind } from "@/features/sessions/model/AgentEvents";
import { statusKey, type StatusKey } from "@/features/sessions/model/statusKey";
import type { NativeSubagent } from "@/features/sessions/model/Subagents";
import { AgentCard } from "@/features/sessions/ui/graph/AgentCard";
import { NativeSubagentCard } from "@/features/sessions/ui/graph/NativeSubagentCard";
import { StatusLabel } from "@/features/sessions/ui/StatusLabel";
import { useT } from "@/ui/i18n/useT";

/**
 * ### CELL_WIDTH
 *
 * The width one leaf of the graph takes, in pixels: a node's circle with its
 * labels under it. The graph layout depends on it.
 */
export const CELL_WIDTH = 132;

/**
 * ### NodeSubject
 *
 * What a graph node stands for, with what it needs to draw itself: you, a
 * team (`name` is `undefined` for one that no longer exists), an agent
 * (`hub` is the secretary, `lead` a session a human or the hub started,
 * `sub` an agent another agent created), or a provider's own sub-agent.
 */
export type NodeSubject =
  | { kind: "me" }
  | { kind: "group"; name: string | undefined; work: number }
  | { kind: "hub" | "lead" | "sub"; agent: Agent; turns: number; queued: number; waiting: boolean }
  | { kind: "native"; sub: NativeSubagent };

const RADIUS: Record<NodeSubject["kind"], number> = { me: 22, hub: 30, group: 26, lead: 22, sub: 18, native: 13 };

/**
 * ### nodeRadius
 *
 * @returns The radius of a node's circle in pixels; the higher in the tree, the larger.
 */
export const nodeRadius = (subject: NodeSubject) => RADIUS[subject.kind];

const PROVIDER_ICON: Record<AgentKind, string> = { claude: "text-orange-500 dark:text-orange-400", codex: "text-sky-500 dark:text-sky-400" };

const STATUS_RING: Record<StatusKey, string> = {
  working: "border-teal-500 dark:border-teal-400",
  needsYou: "border-amber-500 bg-amber-50 dark:bg-amber-500/15",
  failed: "border-red-500",
  stoppedByRestart: "border-dashed border-amber-400",
  stopped: "border-dashed border-amber-400",
  idle: "border-zinc-300 dark:border-zinc-600",
  done: "border-green-500/80",
};

const NATIVE_RING: Record<NativeSubagent["status"], string> = {
  running: "border-teal-500 dark:border-teal-400",
  done: "border-green-500/70",
  failed: "border-red-500",
};

const CIRCLE = "peer relative flex shrink-0 items-center justify-center rounded-full border-2 bg-white dark:bg-zinc-900";
const NAME = "max-w-full truncate rounded bg-background px-1 text-[12px] font-medium text-zinc-900 dark:text-zinc-50";
const DETAIL = "max-w-full truncate rounded bg-background px-1 text-[10px] text-zinc-500";

/**
 * ### GraphNodeView
 *
 * One node of the agent graph: a circle centred on (`x`, `y`) with its name
 * and state under it. An agent's circle shows its status by its ring and its
 * backend by the icon's colour; hovering it shows the full card.
 *
 * @param onSelect - Called on a click; a node without it (you) is not a button.
 */
export function GraphNodeView({ subject, x, y, now, onSelect }: { subject: NodeSubject; x: number; y: number; now: number; onSelect: (() => void) | undefined }) {
  const t = useT();
  const radius = nodeRadius(subject);
  const size = { width: radius * 2, height: radius * 2 };
  const icon = Math.round(radius * 0.9);

  let ring: string;
  let glyph: ReactNode;
  let name: string;
  let detail: ReactNode;
  let card: ReactNode;
  let pulse = false;
  switch (subject.kind) {
    case "me":
      ring = "border-zinc-800 dark:border-zinc-200";
      glyph = <UserRound size={icon} aria-hidden className="text-zinc-800 dark:text-zinc-100" />;
      name = t("sessions.graph.me");
      break;
    case "group":
      ring = subject.name === undefined ? "border-dashed border-zinc-400" : "border-violet-500 dark:border-violet-400";
      glyph = <Users size={icon} aria-hidden className="text-violet-600 dark:text-violet-300" />;
      name = subject.name ?? t("sessions.graph.unknownGroup");
      detail =
        subject.work === 0 ? t("sessions.graph.groupWork.none") : t(subject.work === 1 ? "sessions.graph.groupWork.one" : "sessions.graph.groupWork.other", { count: subject.work });
      break;
    case "native":
      ring = `border-dashed ${NATIVE_RING[subject.sub.status]}`;
      glyph = <Sparkles size={icon} aria-hidden className="text-orange-400" />;
      name = subject.sub.description;
      pulse = subject.sub.status === "running";
      card = <NativeSubagentCard sub={subject.sub} onSelect={() => undefined} />;
      break;
    default: {
      const { agent, turns, queued, waiting } = subject;
      const key = statusKey(agent, { answered: turns > 0, waiting });
      const Glyph = key === "needsYou" ? CircleQuestionMark : subject.kind === "hub" ? Headset : Bot;
      ring = STATUS_RING[key];
      glyph = <Glyph size={icon} aria-hidden className={key === "needsYou" ? "text-amber-600 dark:text-amber-300" : PROVIDER_ICON[agent.provider]} />;
      name = agent.name;
      pulse = key === "working";
      detail = (
        <>
          <StatusLabel agent={agent} turns={turns} queued={queued} waiting={waiting} />
          {agent.statusNote !== undefined && <span className="block max-w-full truncate italic">{agent.statusNote}</span>}
        </>
      );
      card = <AgentCard agent={agent} turns={turns} queued={queued} waiting={waiting} now={now} onSelect={() => undefined} />;
    }
  }

  const halo = pulse && <span aria-hidden className="absolute -inset-1.5 animate-pulse rounded-full border-2 border-teal-400/50" />;
  return (
    <div className="absolute flex flex-col items-center gap-0.5 text-center" style={{ left: x - CELL_WIDTH / 2, top: y - radius, width: CELL_WIDTH }}>
      {onSelect === undefined ? (
        <span className={`${CIRCLE} ${ring}`} style={size}>
          {glyph}
        </span>
      ) : (
        <button type="button" onClick={onSelect} aria-label={name} className={`${CIRCLE} ${ring} transition-transform hover:scale-110 focus-visible:scale-110`} style={size}>
          {halo}
          {glyph}
        </button>
      )}
      <span className={NAME} title={name}>
        {name}
      </span>
      {subject.kind === "hub" && <span className="rounded bg-violet-100 px-1 text-[10px] font-medium text-violet-700 dark:bg-violet-500/20 dark:text-violet-200">{t("sessions.graph.secretary")}</span>}
      {detail !== undefined && <span className={DETAIL}>{detail}</span>}
      {card !== undefined && (
        <div inert className="pointer-events-none absolute left-1/2 z-30 hidden -translate-x-1/2 text-left shadow-lg peer-hover:block peer-focus-visible:block" style={{ top: radius * 2 + 6 }}>
          {card}
        </div>
      )}
    </div>
  );
}
