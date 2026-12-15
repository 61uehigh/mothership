import { describe, expect, it } from "vitest";
import { AcpTurnEvents, acpMcpServers, acpToolName, permissionAnswer, pickLevel, pickModel, readConfigOptions, readUsage } from "@/features/sessions/server/adapters/geminiAcp";

const update = (fields: Record<string, unknown>) => ({ sessionId: "s", update: fields });
const chunk = (text: string) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
/** An MCP tool call as the Antigravity CLI sends it: its own `call_mcp_tool`, of kind `execute`. */
const mcpTool = (server: string, tool: string, args: Record<string, unknown> = {}) => ({ name: "call_mcp_tool", kind: "execute", title: `MCP Tool ${tool}`, rawInput: { ServerName: server, ToolName: tool, Arguments: args } });

describe("AcpTurnEvents", () => {
  it("gathers the reply's chunks into one text, closed by a tool call and by the end of the turn", () => {
    const events = new AcpTurnEvents();
    expect(events.update(chunk("Look"))).toEqual([]);
    expect(events.update(chunk("ing."))).toEqual([]);
    expect(events.update(update({ sessionUpdate: "tool_call", toolCallId: "t1", status: "in_progress", ...mcpTool("mothership", "list_teams") }))).toEqual([
      { type: "text", text: "Looking." },
      { type: "tool", name: "mcp__mothership__list_teams", detail: "{}", id: "t1" },
    ]);
    events.update(chunk("Two teams."));
    expect(events.finish()).toEqual([{ type: "text", text: "Two teams." }]);
    expect(events.output).toBe("Two teams.");
  });

  it("holds a tool call that is only announced until its input arrives, then reports its result once", () => {
    const events = new AcpTurnEvents();
    expect(events.update(update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Read README.md", kind: "read", status: "pending" }))).toEqual([]);
    expect(events.update(update({ sessionUpdate: "tool_call_update", toolCallId: "t1", rawInput: { path: "README.md" } }))).toEqual([{ type: "tool", name: "read", detail: '{"path":"README.md"}', id: "t1" }]);
    const done = update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "content", content: { type: "text", text: "# demo" } }] });
    expect(events.update(done)).toEqual([{ type: "tool_result", id: "t1", output: "# demo", failed: false }]);
    expect(events.update(done)).toEqual([]);
  });

  it("reports a call that arrives already finished, and a failed one as failed", () => {
    const events = new AcpTurnEvents();
    expect(events.update(update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Run tests", kind: "execute", status: "failed", rawOutput: "denied" }))).toEqual([
      { type: "tool", name: "execute", detail: "Run tests", id: "t1" },
      { type: "tool_result", id: "t1", output: "denied", failed: true },
    ]);
  });

  it("reports at the end a call that never got past announced, and skips thoughts and what it cannot read", () => {
    const events = new AcpTurnEvents();
    events.update(update({ sessionUpdate: "tool_call", toolCallId: "t1", name: "manage_task", kind: "other", status: "pending" }));
    expect(events.update(update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hmm" } }))).toEqual([]);
    expect(events.update({ nonsense: true })).toEqual([]);
    expect(events.finish()).toEqual([{ type: "tool", name: "manage_task", detail: "", id: "t1" }]);
    expect(events.output).toBe("");
  });
});

describe("acpToolName", () => {
  it("names an MCP tool by its server and tool, another by its own name, and an unnamed one by its kind", () => {
    expect(acpToolName(mcpTool("mothership", "send_message", { text: "hi" }))).toBe("mcp__mothership__send_message");
    expect(acpToolName({ name: "run_command", kind: "execute", rawInput: { CommandLine: "ls" } })).toBe("run_command");
    expect(acpToolName({ name: undefined, kind: "edit", rawInput: undefined })).toBe("edit");
    expect(acpToolName({ name: undefined, kind: undefined, rawInput: undefined })).toBe("other");
  });

  it("records an MCP call's own arguments as its input", () => {
    const events = new AcpTurnEvents();
    expect(events.update(update({ sessionUpdate: "tool_call", toolCallId: "t1", status: "in_progress", ...mcpTool("mothership", "send_message", { text: "hi" }) }))).toEqual([
      { type: "tool", name: "mcp__mothership__send_message", detail: '{"text":"hi"}', id: "t1" },
    ]);
  });
});

describe("permissionAnswer", () => {
  const options = [
    { optionId: "always", name: "Always allow", kind: "allow_always" },
    { optionId: "yes", name: "Allow", kind: "allow_once" },
    { optionId: "no", name: "Deny", kind: "reject_once" },
  ];
  const session = { folders: ["/work/repo", "/private/work/repo"], allowShell: false, mcpServers: ["mothership"] };
  const ask = (toolCall: Record<string, unknown>, allowShell = false) => permissionAnswer({ sessionId: "s", toolCall: { toolCallId: "t", ...toolCall }, options }, { ...session, allowShell }).answer;
  const why = (toolCall: Record<string, unknown>, allowShell = false) => permissionAnswer({ sessionId: "s", toolCall: { toolCallId: "t", ...toolCall }, options }, { ...session, allowShell }).refused;
  const selected = (optionId: string) => ({ outcome: { outcome: "selected", optionId } });

  it("allows a tool of an MCP server the session was given, though the CLI calls it a command, and a file inside the folder, this once", () => {
    expect(ask(mcpTool("mothership", "ask_human"))).toEqual(selected("yes"));
    expect(ask({ kind: "edit", locations: [{ path: "/work/repo/src/a.ts" }] })).toEqual(selected("yes"));
    expect(ask({ kind: "edit", locations: [{ path: "src/a.ts" }] })).toEqual(selected("yes"));
    expect(ask({ name: "search_web", kind: "other", rawInput: { query: "acp" } })).toEqual(selected("yes"));
  });

  it("allows a file the agent names by the folder's real path", () => {
    expect(ask({ kind: "read", locations: [{ path: "/private/work/repo/README.md" }] })).toEqual(selected("yes"));
  });

  it("refuses a tool of an MCP server the session was not given, a shell session included", () => {
    expect(ask(mcpTool("my-own-server", "delete_everything"), true)).toEqual(selected("no"));
    expect(ask({ name: "call_mcp_tool", kind: "execute", rawInput: "unreadable" }, true)).toEqual(selected("no"));
  });

  it("refuses a shell command unless the session has a shell, and always one that asks to leave the sandbox", () => {
    expect(ask({ name: "run_command", kind: "execute", rawInput: { CommandLine: "rm -rf build" } })).toEqual(selected("no"));
    expect(ask({ name: "run_command", kind: "execute", rawInput: { CommandLine: "pnpm test" } }, true)).toEqual(selected("yes"));
    expect(ask({ name: "run_command", kind: "execute", rawInput: { CommandLine: "pnpm test", BypassSandbox: true } }, true)).toEqual(selected("no"));
  });

  it("refuses what is neither a file, the web, a command, nor an MCP tool: the CLI's own sub-agents and schedules", () => {
    expect(ask({ name: "invoke_subagent", kind: "other" }, true)).toEqual(selected("no"));
    expect(ask({ name: "schedule", kind: undefined }, true)).toEqual(selected("no"));
  });

  it("refuses anything that names a file outside the working directory, a sibling folder with the same prefix included", () => {
    expect(ask({ kind: "read", locations: [{ path: "/Users/me/.ssh/id_rsa" }] })).toEqual(selected("no"));
    expect(ask({ kind: "edit", locations: [{ path: "../other/a.ts" }] })).toEqual(selected("no"));
    expect(ask({ kind: "edit", locations: [{ path: "/work/repo-2/a.ts" }] })).toEqual(selected("no"));
    expect(ask({ kind: "execute", locations: [{ path: "/etc/hosts" }] }, true)).toEqual(selected("no"));
  });

  it("cancels when no option fits or the request cannot be read", () => {
    expect(permissionAnswer({ toolCall: { toolCallId: "t", kind: "execute" }, options: [{ optionId: "yes", kind: "allow_once" }] }, session).answer).toEqual({ outcome: { outcome: "cancelled" } });
    expect(permissionAnswer({ nonsense: true }, { ...session, allowShell: true })).toEqual({ answer: { outcome: { outcome: "cancelled" } }, refused: undefined });
  });

  it("falls back to the lasting option when the agent offers no one-time one", () => {
    expect(permissionAnswer({ toolCall: { toolCallId: "t", kind: "read" }, options: [{ optionId: "always", kind: "allow_always" }] }, session).answer).toEqual(selected("always"));
  });

  it("names the tool and the reason of a refusal, and nothing for a call it allows", () => {
    expect(why(mcpTool("mothership", "ask_human"))).toBeUndefined();
    expect(why(mcpTool("my-own-server", "wipe"))).toEqual({ tool: "mcp__my-own-server__wipe", why: "mcp-server" });
    expect(why({ name: "read_file", kind: "read", locations: [{ path: "/etc/hosts" }] })).toEqual({ tool: "read_file", why: "outside-folder" });
    expect(why({ name: "run_command", kind: "execute" })).toEqual({ tool: "run_command", why: "no-shell" });
    expect(why({ name: "run_command", kind: "execute", rawInput: { BypassSandbox: true } }, true)).toEqual({ tool: "run_command", why: "leaves-sandbox" });
    expect(why({ name: "swarm", kind: "other" })).toEqual({ tool: "swarm", why: "not-offered" });
  });
});

describe("pickModel and pickLevel", () => {
  const options = readConfigOptions([
    { id: "model", name: "Model", options: [{ group: "Gemini 4", options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }] }, { value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" }] },
    { id: "thought_level", options: [{ value: "none", name: "None" }, { value: "low", name: "Low" }, { value: "high", name: "High" }, { value: "extra", name: "Extra" }] },
    { broken: true },
  ]);
  const model = options?.find((option) => option.id === "model");
  const level = options?.find((option) => option.id === "thought_level");

  it("reads flat and grouped choices and skips an option it cannot read", () => {
    expect(options?.map((option) => [option.id, option.choices.length])).toEqual([["model", 2], ["thought_level", 4]]);
    expect(readConfigOptions(undefined)).toBeUndefined();
  });

  it("finds a model by value or by name, whatever the case", () => {
    expect(pickModel(model, "gemini-3.8-flash")).toEqual({ value: "gemini-3.8-flash", level: undefined });
    expect(pickModel(model, "gemini 4 neon")).toEqual({ value: "gemini-4-neon", level: undefined });
  });

  it("takes a model named with its effort as the model plus that level", () => {
    expect(pickModel(model, "gemini-4-neon-high")).toEqual({ value: "gemini-4-neon", level: "high" });
  });

  it("says what is offered when the model is not, and sends the name as it is when nothing is listed", () => {
    expect(pickModel(model, "gpt-9")).toEqual({ missing: ["gemini-4-neon", "gemini-3.8-flash"] });
    expect(pickModel(undefined, "gemini-4-neon-high")).toEqual({ value: "gemini-4-neon-high", level: undefined });
  });

  it("matches a level by value or name, xhigh as the CLI's Extra, and nothing for a level the model lacks", () => {
    expect(pickLevel(level, "high")).toBe("high");
    expect(pickLevel(level, "xhigh")).toBe("extra");
    expect(pickLevel(level, "medium")).toBeUndefined();
    expect(pickLevel(undefined, "high")).toBeUndefined();
  });
});

describe("readUsage", () => {
  it("reads a turn's tokens as the CLI reports them, with no cost", () => {
    expect(readUsage({ inputTokens: 22398, outputTokens: 159, cachedReadTokens: 12, cachedWriteTokens: 0, thoughtTokens: 110, totalTokens: 22557 })).toEqual({
      inputTokens: 22398,
      outputTokens: 159,
      cacheReadTokens: 12,
      cacheWriteTokens: 0,
      costUsd: 0,
      billing: "subscription",
    });
    expect(readUsage(undefined)).toBeUndefined();
  });
});

describe("acpMcpServers", () => {
  const servers = [
    { name: "mothership", transport: "stdio" as const, command: "node", args: ["control-mcp.mjs"], env: { MOTHERSHIP_TOKEN: "t" } },
    { name: "linear", transport: "http" as const, url: "https://mcp.example/mcp", headers: { Authorization: "Bearer x" } },
  ];

  it("gives stdio servers to every agent and remote ones only to an agent that takes HTTP", () => {
    expect(acpMcpServers(servers, { http: false })).toEqual([{ name: "mothership", command: "node", args: ["control-mcp.mjs"], env: [{ name: "MOTHERSHIP_TOKEN", value: "t" }] }]);
    expect(acpMcpServers(servers, { http: true })[1]).toEqual({ type: "http", name: "linear", url: "https://mcp.example/mcp", headers: [{ name: "Authorization", value: "Bearer x" }] });
  });
});
