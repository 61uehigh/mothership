import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@/features/sessions/model/AgentEvents";
import type { AgentRequest } from "@/features/sessions/server/adapters/AgentAdapter";
import { runAcpTurn } from "@/features/sessions/server/adapters/geminiAdapter";

/**
 * A stand-in ACP agent, run with `node -e`. It answers the way the protocol
 * says an agent does and, in its last message, tells what the client sent
 * it, so a test can check both directions. Its last argument picks how the
 * turn goes.
 */
const FAKE_AGENT = String.raw`
const scenario = process.argv[1];
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const update = (fields) => send({ method: "session/update", params: { sessionId: "s-1", update: fields } });
const chunk = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const received = [];
const answers = new Map();
let nextId = 100;
const ask = (params) => new Promise((resolve) => { const id = nextId++; answers.set(id, resolve); send({ id, method: "session/request_permission", params }); });
const OPTIONS = [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Deny", kind: "reject_once" }];
const CONFIG = [
  { id: "model", options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }] },
  { id: "thought_level", options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }] },
];
let promptId;
let prompts = 0;
require("node:readline").createInterface({ input: process.stdin }).on("line", async (line) => {
  const message = JSON.parse(line);
  if (message.method === undefined) return answers.get(message.id)?.(message.result ?? message.error);
  received.push([message.method, message.params]);
  const reply = (result) => send({ id: message.id, result });
  switch (message.method) {
    case "initialize":
      return reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: scenario === "load" ? {} : { resume: {} }, mcpCapabilities: { http: false } } });
    case "session/new":
      if (scenario === "signed-out") return send({ id: message.id, error: { code: -32000, message: "Authentication required" } });
      return reply({ sessionId: "s-1", configOptions: CONFIG });
    case "session/load":
      chunk("An answer from an earlier turn.");
      return reply({ configOptions: CONFIG });
    case "session/resume":
      return reply({ configOptions: CONFIG });
    case "session/set_config_option":
      return reply({ configOptions: CONFIG });
    case "session/cancel":
      return send({ id: promptId, result: { stopReason: "cancelled" } });
    case "session/prompt": {
      promptId = message.id;
      prompts += 1;
      if (prompts === 1) {
        chunk("On ");
        chunk("it.");
      }
      if (scenario === "hang") return;
      if (scenario === "dies") { process.stderr.write("quota exhausted"); process.exit(3); }
      // The Antigravity CLI ends the turn on a refusal, before the agent answers.
      if (scenario === "refused-forever" || (scenario === "refused-once" && prompts === 1)) {
        await ask({ sessionId: "s-1", toolCall: { toolCallId: "r" + prompts, name: "run_command", kind: "execute", rawInput: { CommandLine: "ls" } }, options: OPTIONS });
        return reply({ stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 10 } });
      }
      if (scenario === "refused-once") {
        chunk(JSON.stringify({ received }));
        return reply({ stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 10 } });
      }
      // The shapes the Antigravity CLI sends: an MCP tool is its own "call_mcp_tool", of kind "execute".
      const call = { toolCallId: "t1", name: "call_mcp_tool", title: "MCP Tool list_teams", kind: "execute", rawInput: { ServerName: "mothership", ToolName: "list_teams", Arguments: {} } };
      update({ sessionUpdate: "tool_call", ...call, status: "in_progress" });
      update({ sessionUpdate: "tool_call_update", ...call, status: "pending" });
      const mcp = await ask({ sessionId: "s-1", toolCall: { ...call, status: "pending" }, options: OPTIONS });
      update({ sessionUpdate: "tool_call_update", ...call, status: "completed", content: [{ type: "content", content: { type: "text", text: "Docs crew" } }] });
      const shell = await ask({ sessionId: "s-1", toolCall: { toolCallId: "t2", name: "run_command", title: "rm -rf /", kind: "execute", rawInput: { CommandLine: "rm -rf /" } }, options: OPTIONS });
      // Something this client does not offer: it must refuse, not hang.
      const read = await new Promise((resolve) => { const id = nextId++; answers.set(id, resolve); send({ id, method: "fs/read_text_file", params: { path: "/etc/hosts" } }); });
      chunk(JSON.stringify({ received, mcp, shell, read }));
      return reply({ stopReason: scenario === "refusal" ? "refusal" : "end_turn", usage: { inputTokens: 120, outputTokens: 30, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 10, totalTokens: 150 } });
    }
    default:
      return send({ id: message.id, error: { code: -32601, message: "Method not found" } });
  }
});
`;

function request(patch: Partial<AgentRequest> = {}): AgentRequest {
  return {
    prompt: "Which teams are there?",
    sessionRef: undefined,
    model: undefined,
    effort: undefined,
    mcpServers: [{ name: "mothership", transport: "stdio", command: "node", args: ["control-mcp.mjs"], env: { MOTHERSHIP_TOKEN: "secret" } }],
    claudeConnectors: [],
    workingDirectory: process.cwd(),
    allowShell: false,
    allowGit: false,
    approve: async () => false,
    signal: new AbortController().signal,
    promptSuggestions: false,
    onSuggestion: () => undefined,
    suggestionSignal: new AbortController().signal,
    onSuggestionWait: () => undefined,
    ...patch,
  };
}

async function turn(scenario: string, patch: Partial<AgentRequest> = {}): Promise<Array<AgentEvent>> {
  const events: Array<AgentEvent> = [];
  for await (const event of runAcpTurn(request(patch), { command: process.execPath, args: ["-e", FAKE_AGENT, scenario] })) events.push(event);
  return events;
}

/** What the fake agent said it received and was answered, from the turn's last text. */
function report(events: Array<AgentEvent>): { received: Array<[string, Record<string, unknown>]>; mcp: unknown; shell: unknown; read: unknown } {
  const done = events.at(-1);
  if (done?.type !== "done") throw new Error(`The turn did not finish: ${JSON.stringify(done)}`);
  return JSON.parse(done.output);
}

describe("runAcpTurn", () => {
  it("opens a session with this session's MCP servers, streams text and tool calls in order, and answers permission requests", async () => {
    const events = await turn("new");
    expect(events.slice(0, 4)).toEqual([
      { type: "session", ref: "s-1" },
      { type: "text", text: "On it." },
      { type: "tool", name: "mcp__mothership__list_teams", detail: "{}", id: "t1" },
      { type: "tool_result", id: "t1", output: "Docs crew", failed: false },
    ]);
    const { received, mcp, shell, read } = report(events);
    expect(received.map(([method]) => method)).toEqual(["initialize", "session/new", "session/prompt"]);
    expect(received[1][1]).toEqual({ cwd: process.cwd(), mcpServers: [{ name: "mothership", command: "node", args: ["control-mcp.mjs"], env: [{ name: "MOTHERSHIP_TOKEN", value: "secret" }] }] });
    expect(received[2][1]).toEqual({ sessionId: "s-1", prompt: [{ type: "text", text: "Which teams are there?" }] });
    expect(mcp).toEqual({ outcome: { outcome: "selected", optionId: "yes" } });
    expect(shell).toEqual({ outcome: { outcome: "selected", optionId: "no" } });
    expect(read).toMatchObject({ code: -32601 });
    expect(events.at(-1)).toMatchObject({ type: "done", totals: undefined, usage: { inputTokens: 120, outputTokens: 30, costUsd: 0, billing: "subscription" } });
  });

  it("carries the turn on, telling the agent why, when a refusal ended it before the agent answered", async () => {
    const events = await turn("refused-once");
    const prompts = report(events).received.filter(([method]) => method === "session/prompt").map(([, params]) => (params.prompt as Array<{ text: string }>)[0].text);
    expect(prompts).toEqual(["Which teams are there?", expect.stringContaining("Your call to run_command was refused")]);
    expect(prompts[1]).toContain("this session has no shell");
    expect(events.at(-1)).toMatchObject({ type: "done", usage: { inputTokens: 200, outputTokens: 20 } });
  });

  it("fails the turn when the agent keeps making a call the session does not allow", async () => {
    const events = await turn("refused-forever");
    expect(events.at(-1)).toMatchObject({ type: "error", failure: { code: "run-failed", reason: "It kept making a call this session does not allow (run_command)" } });
    expect(events.filter((event) => event.type === "text")).toEqual([{ type: "text", text: "On it." }]);
  });

  it("resumes a session by id without a new session event, and sets the model and the level from its name", async () => {
    const events = await turn("resume", { sessionRef: "s-1", model: "gemini-4-neon-high" });
    expect(events.some((event) => event.type === "session")).toBe(false);
    const { received } = report(events);
    expect(received.map(([method]) => method)).toEqual(["initialize", "session/resume", "session/set_config_option", "session/set_config_option", "session/prompt"]);
    expect(received[1][1]).toMatchObject({ sessionId: "s-1", cwd: process.cwd() });
    expect(received[2][1]).toEqual({ sessionId: "s-1", configId: "model", value: "gemini-4-neon" });
    expect(received[3][1]).toEqual({ sessionId: "s-1", configId: "thought_level", value: "high" });
  });

  it("loads the session when the agent cannot resume, leaving the replayed history out of the turn", async () => {
    const events = await turn("load", { sessionRef: "s-1", effort: "low" });
    expect(events.filter((event) => event.type === "text").map((event) => event.text)[0]).toBe("On it.");
    expect(report(events).received.map(([method]) => method)).toEqual(["initialize", "session/load", "session/set_config_option", "session/prompt"]);
  });

  it("fails the turn, naming what is offered, when the model is not", async () => {
    expect(await turn("new", { model: "gpt-9" })).toEqual([
      { type: "session", ref: "s-1" },
      { type: "error", message: 'Gemini run failed: Model "gpt-9" is not offered. Offered: gemini-4-neon', failure: { code: "run-failed", provider: "gemini", reason: 'Model "gpt-9" is not offered. Offered: gemini-4-neon' } },
    ]);
  });

  it("reports the agent's own words when it is not signed in, and its stop reason when the turn did not end normally", async () => {
    expect(await turn("signed-out")).toEqual([{ type: "error", message: "Gemini run failed: Authentication required", failure: { code: "run-failed", provider: "gemini", reason: "Authentication required" } }]);
    expect((await turn("refusal")).at(-1)).toMatchObject({ type: "error", failure: { code: "run-failed", reason: "refusal" } });
  });

  it("keeps what was said and reports a cut stream when the agent's process dies mid-turn", async () => {
    const events = await turn("dies");
    expect(events.slice(1)).toEqual([
      { type: "text", text: "On it." },
      { type: "error", message: "The agent process ended (exit code 3): quota exhausted", failure: { code: "stream-ended", provider: "gemini" } },
    ]);
  });

  it("keeps what was said and ends with neither done nor error once the turn is stopped", async () => {
    const stop = new AbortController();
    const events: Array<AgentEvent> = [];
    for await (const event of runAcpTurn(request({ signal: stop.signal }), { command: process.execPath, args: ["-e", FAKE_AGENT, "hang"] })) {
      events.push(event);
      if (event.type === "session") setTimeout(() => stop.abort(), 200);
    }
    expect(events).toEqual([
      { type: "session", ref: "s-1" },
      { type: "text", text: "On it." },
    ]);
  });

  it("reports a CLI that is not installed as a failed run", async () => {
    const events: Array<AgentEvent> = [];
    for await (const event of runAcpTurn(request(), { command: "/nonexistent/agy", args: ["acp"] })) events.push(event);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "error", failure: { code: "run-failed", provider: "gemini" } });
  });
});
