"use client";

import { useEffect, useRef } from "react";
import { treePath, type GraphNode } from "@/features/sessions/model/GraphTree";

/**
 * ### Packet
 *
 * One message on its way across the graph, from one node id to another.
 * - `message`: something said or asked, e.g. your instruction to a lead or a lead's to a sub-agent.
 * - `report`: a finished turn's result going back to whoever asked.
 * - `question`: an agent asking you.
 */
export type Packet = {
  key: string;
  from: string;
  to: string;
  kind: "message" | "report" | "question";
  /** Shown beside the dot, cut to fit; empty for none. */
  text: string;
  /** Milliseconds to wait before it sets off, so replayed messages go one after another. */
  delay: number;
};

/** Pixels a packet travels per second, within the limits below. */
const SPEED = 190;
const MIN_MS = 1100;
const MAX_MS = 3600;

const LOOK: Record<Packet["kind"], string> = {
  message: "bg-violet-600 text-white",
  report: "bg-emerald-600 text-white",
  question: "bg-amber-400 text-zinc-950",
};

/**
 * ### GraphPackets
 *
 * Draws each packet travelling along the tree's edges from its sender to
 * its receiver (see `treePath`), then reports it done. A packet whose
 * ends are not both drawn is reported done at once.
 *
 * @param point - The centre of a node in the graph's own pixels.
 */
export function GraphPackets({
  packets,
  nodes,
  point,
  onDone,
}: {
  packets: Array<Packet>;
  nodes: Array<GraphNode>;
  point: (id: string) => { x: number; y: number } | undefined;
  onDone: (key: string) => void;
}) {
  return packets.map((packet) => {
    const stops = (treePath(nodes, packet.from, packet.to) ?? []).map(point);
    const route = stops.some((stop) => stop === undefined) ? "" : stops.map((stop) => `${stop?.x},${stop?.y}`).join(" ");
    return <PacketView key={packet.key} packet={packet} route={route} onDone={onDone} />;
  });
}

/** `route` is the stops as "x,y x,y …", a string so the animation restarts only when the way itself changes. */
function PacketView({ packet, route, onDone }: { packet: Packet; route: string; onDone: (key: string) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { key, delay } = packet;
  useEffect(() => {
    const element = ref.current;
    const stops = route === "" ? [] : route.split(" ").map((stop) => stop.split(",").map(Number));
    if (element === null || stops.length < 2) {
      onDone(key);
      return;
    }
    const lengths = stops.slice(1).map(([x, y], i) => Math.hypot(x - stops[i][0], y - stops[i][1]));
    const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
    let travelled = 0;
    const moves = stops.map(([x, y], i) => {
      if (i > 0) travelled += lengths[i - 1];
      return { transform: `translate(${x}px, ${y}px) translate(-50%, -50%)`, offset: Math.min(1, travelled / total) };
    });
    const timing = { duration: Math.min(MAX_MS, Math.max(MIN_MS, (total / SPEED) * 1000)), delay, easing: "linear", fill: "both" } as const;
    const move = element.animate(moves, timing);
    const fade = element.animate([{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], timing);
    move.onfinish = () => onDone(key);
    return () => {
      move.cancel();
      fade.cancel();
    };
  }, [route, key, delay, onDone]);

  return (
    <span
      ref={ref}
      aria-hidden
      className={`pointer-events-none absolute left-0 top-0 z-20 flex max-w-44 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none opacity-0 shadow-md ${LOOK[packet.kind]}`}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-current" />
      {packet.text !== "" && <span className="truncate">{packet.text}</span>}
    </span>
  );
}
