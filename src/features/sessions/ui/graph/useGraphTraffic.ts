"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Agent, AgentMessage, AgentStatus, LiveUpdate } from "@/features/sessions/model/Agent";
import { ME_NODE } from "@/features/sessions/model/GraphTree";
import type { Packet } from "@/features/sessions/ui/graph/GraphPackets";

/** Only what just happened sets a packet off; an update about something older (a reconnect, a late delivery) does not. */
const FRESH_MS = 15_000;
/** Packets drawn at once; older ones are dropped first. */
const MAX_PACKETS = 30;
/** Messages a replay shows, and the gap between them. */
const REPLAY_COUNT = 12;
const REPLAY_GAP_MS = 550;

const firstLine = (text: string) => text.trim().split("\n")[0].slice(0, 60);

const messagePacket = (message: AgentMessage, key: string, delay: number): Packet => ({
  key,
  from: message.senderId ?? ME_NODE,
  to: message.agentId,
  kind: message.kind === "report" ? "report" : "message",
  text: firstLine(message.text),
  delay,
});

/**
 * ### useGraphTraffic
 *
 * The messages moving across the agent graph right now, from live updates:
 * a message from its sender to its receiver, a question from the agent to
 * you, and the end of a turn of a session you started from that session back
 * to you (its answer is not a message, so the turn's end stands for it). Nothing moves
 * for a visitor who asked for reduced motion.
 *
 * @returns `packets` to draw, `done` to drop one that arrived, and `replay` to send the latest messages across again.
 */
export function useGraphTraffic({
  agents,
  messages,
  subscribe,
}: {
  agents: Array<Agent>;
  messages: Array<AgentMessage>;
  subscribe: (listener: (update: LiveUpdate) => void) => () => void;
}): { packets: Array<Packet>; done: (key: string) => void; replay: () => void } {
  const [packets, setPackets] = useState<Array<Packet>>([]);
  const seen = useRef(new Set<string>());
  const statuses = useRef(new Map<string, AgentStatus>());
  const latest = useRef(messages);
  const replays = useRef(0);
  const answers = useRef(0);

  useEffect(() => {
    latest.current = messages;
  }, [messages]);
  useEffect(() => {
    for (const agent of agents) if (!statuses.current.has(agent.id)) statuses.current.set(agent.id, agent.status);
  }, [agents]);

  const send = useCallback((added: Array<Packet>) => {
    if (added.length === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setPackets((current) => [...current, ...added].slice(-MAX_PACKETS));
  }, []);

  useEffect(
    () =>
      subscribe((update) => {
        const fresh = (at: number) => Date.now() - at < FRESH_MS;
        if (update.type === "message") {
          const { message } = update;
          if (seen.current.has(message.id) || !fresh(message.createdAt)) return;
          seen.current.add(message.id);
          send([messagePacket(message, message.id, 0)]);
        } else if (update.type === "question") {
          const { question } = update;
          if (question.status !== "open" || seen.current.has(question.id) || !fresh(question.createdAt)) return;
          seen.current.add(question.id);
          send([{ key: question.id, from: question.agentId, to: ME_NODE, kind: "question", text: firstLine(question.question), delay: 0 }]);
        } else if (update.type === "agent") {
          const { agent } = update;
          const before = statuses.current.get(agent.id);
          statuses.current.set(agent.id, agent.status);
          if (before !== "running" || agent.status !== "idle") return;
          // Whoever gave the agent its first message is who its turns answer to; another agent gets a report message instead.
          const first = latest.current.find((message) => message.agentId === agent.id);
          if (agent.parentId !== undefined || first === undefined || first.senderId !== undefined) return;
          answers.current += 1;
          send([{ key: `answer-${agent.id}-${answers.current}`, from: agent.id, to: ME_NODE, kind: "report", text: "", delay: 0 }]);
        }
      }),
    [subscribe, send],
  );

  const done = useCallback((key: string) => setPackets((current) => current.filter((packet) => packet.key !== key)), []);
  const replay = useCallback(() => {
    replays.current += 1;
    send(latest.current.slice(-REPLAY_COUNT).map((message, i) => messagePacket(message, `replay-${replays.current}-${message.id}`, i * REPLAY_GAP_MS)));
  }, [send]);
  return { packets, done, replay };
}
