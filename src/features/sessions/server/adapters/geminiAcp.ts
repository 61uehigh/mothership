import path from "node:path";
import { z } from "zod";
import { clipToolOutput, type AgentEvent, type Effort, type TurnUsage } from "@/features/sessions/model/AgentEvents";
import type { McpServer } from "@/platform/mcp/mcpConfig";

/**
 * The parts of the Agent Client Protocol (ACP) a turn needs, read leniently:
 * a field in another shape is treated as absent, so a newer Antigravity CLI
 * that adds fields does not break a turn.
 */

const contentBlockSchema = z.object({ type: z.string(), text: z.string().optional() });

const toolContentSchema = z.object({
  type: z.string(),
  content: contentBlockSchema.optional(),
  path: z.string().optional(),
});

const toolCallSchema = z.object({
  toolCallId: z.string(),
  /** The tool's own name (`read_file`, `call_mcp_tool`): not in the protocol, but the Antigravity CLI sends it. */
  name: z.string().optional(),
  title: z.string().optional(),
  kind: z.string().optional(),
  status: z.string().optional(),
  rawInput: z.unknown().optional(),
  rawOutput: z.unknown().optional(),
  content: z.array(toolContentSchema).optional().catch(undefined),
  locations: z.array(z.object({ path: z.string() })).optional().catch(undefined),
});

const updateSchema = z.object({ update: z.object({ sessionUpdate: z.string() }).loose() });

/**
 * ### AcpToolCall
 *
 * A tool call as the agent reports it, in `session/update` and in
 * `session/request_permission`.
 */
export type AcpToolCall = z.infer<typeof toolCallSchema>;

/** The Antigravity CLI calls every MCP tool through one tool of its own, with the server and tool in its input. */
const MCP_TOOL = "call_mcp_tool";
const mcpInputSchema = z.object({ ServerName: z.string(), ToolName: z.string(), Arguments: z.unknown().optional() });

/** The MCP server and tool a call is for; `undefined` for any other tool. */
function mcpCall(call: Pick<AcpToolCall, "name" | "rawInput">): z.infer<typeof mcpInputSchema> | undefined {
  if (call.name !== MCP_TOOL) return undefined;
  const input = mcpInputSchema.safeParse(call.rawInput);
  return input.success ? input.data : undefined;
}

/**
 * ### acpToolName
 *
 * @returns What a tool call is recorded as: an MCP tool as
 *   `mcp__<server>__<tool>` (the form Claude's are recorded in), any other by
 *   the tool's own name, or by its kind (`read`, `edit`, `execute`, ...) when
 *   the agent does not name it.
 */
export function acpToolName(call: Pick<AcpToolCall, "name" | "kind" | "rawInput">): string {
  const mcp = mcpCall(call);
  if (mcp !== undefined) return `mcp__${mcp.ServerName}__${mcp.ToolName}`;
  return call.name ?? call.kind ?? "other";
}

const asText = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

function toolDetail(call: AcpToolCall): string {
  const mcp = mcpCall(call);
  if (mcp !== undefined) return asText(mcp.Arguments ?? {});
  if (call.rawInput !== undefined && call.rawInput !== null) return asText(call.rawInput);
  // No input reported: the sentence about the call, or the files it touches.
  return call.title ?? (call.locations ?? []).map((location) => location.path).join(", ");
}

function toolOutput(call: AcpToolCall): string {
  const shown = (call.content ?? []).flatMap((item) => (item.content?.text !== undefined ? [item.content.text] : item.type === "diff" && item.path !== undefined ? [`Changed ${item.path}`] : []));
  if (shown.length > 0) return shown.join("\n");
  if (call.rawOutput === undefined || call.rawOutput === null) return "";
  return asText(call.rawOutput);
}

const ENDED = new Set(["completed", "failed"]);

/**
 * ### AcpTurnEvents
 *
 * Turns one turn's `session/update` notifications into mothership's events.
 * The agent's reply arrives in chunks, so they are gathered into one `text`
 * event, closed when a tool call starts or the turn ends. A tool call is
 * reported once its input is known (an agent may announce it first and send
 * the input after), and its result when it completes or fails.
 */
export class AcpTurnEvents {
  #text = "";
  #lastText = "";
  #chunks = 0;
  /** Tool calls seen so far; `reported` once their `tool` event went out, `ended` once their result did. */
  readonly #calls = new Map<string, { call: AcpToolCall; reported: boolean; ended: boolean }>();

  /**
   * ### update
   *
   * @param params - The params of one `session/update` notification.
   * @returns The events it adds, in order; none for updates a turn's history does not keep (thoughts, plans, mode changes).
   */
  update(params: unknown): Array<AgentEvent> {
    const parsed = updateSchema.safeParse(params);
    if (!parsed.success) return [];
    const { update } = parsed.data;
    if (update.sessionUpdate === "agent_message_chunk") {
      const block = contentBlockSchema.safeParse(update.content);
      if (block.success && block.data.type === "text") {
        this.#text += block.data.text ?? "";
        this.#chunks += 1;
      }
      return [];
    }
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return [];
    const call = toolCallSchema.safeParse(update);
    if (!call.success) return [];
    return [...this.#closeText(), ...this.#tool(call.data)];
  }

  /**
   * ### finish
   *
   * @returns What is still held when the turn ends: the last text, and tool calls never reported.
   */
  finish(): Array<AgentEvent> {
    const held = [...this.#calls.values()].filter((entry) => !entry.reported);
    return [...held.flatMap((entry) => this.#report(entry)), ...this.#closeText()];
  }

  /** How many pieces of the agent's reply have arrived; it going up means the agent said something since. */
  get chunks(): number {
    return this.#chunks;
  }

  /** The turn's last text: what the agent answered with. */
  get output(): string {
    return this.#lastText;
  }

  #closeText(): Array<AgentEvent> {
    const text = this.#text;
    this.#text = "";
    if (text.trim() === "") return [];
    this.#lastText = text;
    return [{ type: "text", text }];
  }

  #tool(update: AcpToolCall): Array<AgentEvent> {
    const known = this.#calls.get(update.toolCallId);
    // An update carries only the fields that changed, so it is laid over what is known.
    const entry = known ?? { call: update, reported: false, ended: false };
    if (known !== undefined) known.call = { ...known.call, ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)) } as AcpToolCall;
    else this.#calls.set(update.toolCallId, entry);
    const { call } = entry;
    const ended = call.status !== undefined && ENDED.has(call.status);
    const events: Array<AgentEvent> = [];
    // Held while the call is only announced: its input may follow in the next update.
    if (!entry.reported && (ended || call.status === "in_progress" || (call.rawInput !== undefined && call.rawInput !== null))) events.push(...this.#report(entry));
    if (ended && !entry.ended) {
      entry.ended = true;
      events.push({ type: "tool_result", id: call.toolCallId, output: clipToolOutput(toolOutput(call)), failed: call.status === "failed" });
    }
    return events;
  }

  #report(entry: { call: AcpToolCall; reported: boolean }): Array<AgentEvent> {
    entry.reported = true;
    return [{ type: "tool", name: acpToolName(entry.call), detail: toolDetail(entry.call), id: entry.call.toolCallId }];
  }
}

const permissionSchema = z.object({
  toolCall: toolCallSchema,
  options: z.array(z.object({ optionId: z.string(), kind: z.string() })),
});

/**
 * ### AcpPermissionAnswer
 *
 * The result of a `session/request_permission` request.
 */
export type AcpPermissionAnswer = { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } };

/**
 * ### AcpSessionLimits
 *
 * What a session may do, for {@link permissionAnswer}.
 */
export type AcpSessionLimits = {
  /** The working directory, in every spelling the agent may use for it (as given, and with links resolved). */
  folders: ReadonlyArray<string>;
  /** Shell commands are allowed (a session in its own worktree). */
  allowShell: boolean;
  /** Names of the MCP servers mothership gave this session. */
  mcpServers: ReadonlyArray<string>;
};

/** Kinds of tool that read or change files, or read the web: allowed when they stay inside the session's folder. */
const FILE_AND_WEB_KINDS = new Set(["read", "edit", "delete", "move", "search", "fetch"]);
/** Tools allowed by name, whatever kind the agent gives them. */
const ALLOWED_TOOLS = new Set(["search_web"]);

const isInside = (folder: string, file: string) => {
  const relative = path.relative(folder, path.resolve(folder, file));
  return !relative.startsWith("..") && !path.isAbsolute(relative);
};

/**
 * ### AcpRefusal
 *
 * Why a tool call was refused:
 * - `mcp-server`: a tool of an MCP server this session was not given;
 * - `outside-folder`: it names a file outside the session's folder;
 * - `no-shell`: a command, in a session without a shell;
 * - `leaves-sandbox`: a command that asks to run outside the CLI's sandbox;
 * - `not-offered`: a tool sessions here do not get (the CLI's own sub-agents, schedules, workflows).
 */
export type AcpRefusal = "mcp-server" | "outside-folder" | "no-shell" | "leaves-sandbox" | "not-offered";

function refusal(call: AcpToolCall, session: AcpSessionLimits): AcpRefusal | undefined {
  // The CLI also loads the MCP servers in your own Antigravity config; only the ones this session was given are answered for.
  const mcp = mcpCall(call);
  if (mcp !== undefined) return session.mcpServers.includes(mcp.ServerName) ? undefined : "mcp-server";
  if (call.name === MCP_TOOL) return "mcp-server";
  if ((call.locations ?? []).some((location) => !session.folders.some((folder) => isInside(folder, location.path)))) return "outside-folder";
  if (call.kind === "execute") {
    if (!session.allowShell) return "no-shell";
    const input = z.object({ BypassSandbox: z.boolean().optional() }).safeParse(call.rawInput);
    // A command may ask to run outside the CLI's sandbox; that is never answered yes.
    return input.success && input.data.BypassSandbox === true ? "leaves-sandbox" : undefined;
  }
  return (call.kind !== undefined && FILE_AND_WEB_KINDS.has(call.kind)) || (call.name !== undefined && ALLOWED_TOOLS.has(call.name)) ? undefined : "not-offered";
}

/**
 * ### permissionAnswer
 *
 * Answers the agent's request to run a tool, since no human is attached:
 * - an MCP tool is allowed when its server is one this session was given;
 * - anything that names a file outside the session's folder is refused;
 * - a shell command is allowed only when the session has a shell (its own
 *   worktree), and never one that asks to leave the CLI's sandbox;
 * - reading, searching, and changing files, and reading the web, are allowed;
 * - anything else is refused (the CLI's own sub-agents, schedules, workflows).
 *
 * It allows or refuses this one call (`allow_once`, `reject_once`) when the
 * agent offers that, so nothing is saved to your Antigravity permission rules.
 *
 * @param params - The request's params.
 * @returns `answer`: the option to select, or `cancelled` when the request
 *   cannot be read or offers no fitting option. `refused`: the tool and the
 *   reason, when the call was refused.
 */
export function permissionAnswer(params: unknown, session: AcpSessionLimits): { answer: AcpPermissionAnswer; refused: { tool: string; why: AcpRefusal } | undefined } {
  const parsed = permissionSchema.safeParse(params);
  if (!parsed.success) return { answer: { outcome: { outcome: "cancelled" } }, refused: undefined };
  const { toolCall, options } = parsed.data;
  const why = refusal(toolCall, session);
  const wanted = why === undefined ? "allow" : "reject";
  const option = options.find((candidate) => candidate.kind === `${wanted}_once`) ?? options.find((candidate) => candidate.kind.startsWith(wanted));
  return {
    answer: option === undefined ? { outcome: { outcome: "cancelled" } } : { outcome: { outcome: "selected", optionId: option.optionId } },
    refused: why === undefined ? undefined : { tool: acpToolName(toolCall), why },
  };
}

const choiceSchema = z.object({ value: z.string(), name: z.string().optional() });
const configOptionSchema = z.object({
  id: z.string(),
  // Flat, or in named groups.
  options: z.array(z.union([choiceSchema, z.object({ options: z.array(choiceSchema) })])).catch([]),
});

/**
 * ### AcpConfigOption
 *
 * One session option the agent offers (its model, its thinking level), with
 * the values it accepts.
 */
export type AcpConfigOption = { id: string; choices: Array<{ value: string; name: string | undefined }> };

/**
 * ### readConfigOptions
 *
 * @param raw - `configOptions` from a session response.
 * @returns The options that could be read; `undefined` when the agent sent none.
 */
export function readConfigOptions(raw: unknown): Array<AcpConfigOption> | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((item) => {
    const parsed = configOptionSchema.safeParse(item);
    if (!parsed.success) return [];
    const choices = parsed.data.options.flatMap((option) => ("options" in option ? option.options : [option]));
    return [{ id: parsed.data.id, choices: choices.map(({ value, name }) => ({ value, name })) }];
  });
}

const same = (a: string, b: string | undefined) => b !== undefined && a.toLowerCase() === b.toLowerCase();

/**
 * ### MODEL_LEVEL_SUFFIX
 *
 * `agy models` names a model once per thinking level (`gemini-4-neon-high`);
 * the session's `model` option lists the model alone, and the level is its
 * own option.
 */
export const MODEL_LEVEL_SUFFIX = /-(low|medium|high|xhigh|max)$/;

/**
 * ### ModelPick
 *
 * How to set a session's model: the value to send, and the thinking level
 * that was part of the model's name, when it was.
 */
export type ModelPick = { value: string; level: string | undefined } | { missing: Array<string> };

/**
 * ### pickModel
 *
 * Finds `model` among the values the agent offers, by value or by name. A
 * name ending in an effort (`...-high`) also matches the model without it.
 *
 * @param option - The session's `model` option; `undefined` when the agent did not list one, and `model` is then sent as it is.
 * @returns `missing`, with what the agent offers, when nothing matches.
 */
export function pickModel(option: AcpConfigOption | undefined, model: string): ModelPick {
  if (option === undefined) return { value: model, level: undefined };
  const find = (wanted: string) => option.choices.find((choice) => same(wanted, choice.value) || same(wanted, choice.name));
  const exact = find(model);
  if (exact !== undefined) return { value: exact.value, level: undefined };
  const suffix = MODEL_LEVEL_SUFFIX.exec(model);
  const family = suffix === null ? undefined : find(model.slice(0, suffix.index));
  if (suffix !== null && family !== undefined) return { value: family.value, level: suffix[1] };
  return { missing: option.choices.map((choice) => choice.value) };
}

/** What the Antigravity CLI calls a level mothership names differently. */
const LEVEL_NAMES: Record<string, Array<string>> = { xhigh: ["xhigh", "extra"] };

/**
 * ### pickLevel
 *
 * @param option - The session's `thought_level` option; absent for a model with one level.
 * @param level - An {@link Effort}, or a level from a model's name.
 * @returns The value to set; `undefined` when the model does not offer the level, which then keeps its default.
 */
export function pickLevel(option: AcpConfigOption | undefined, level: Effort | string): string | undefined {
  const names = LEVEL_NAMES[level] ?? [level];
  return option?.choices.find((choice) => names.some((name) => same(name, choice.value) || same(name, choice.name)))?.value;
}

const usageSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  cachedReadTokens: z.number().catch(0),
  cachedWriteTokens: z.number().catch(0),
});

/**
 * ### readUsage
 *
 * @param raw - `usage` from a `session/prompt` response: the tokens of every model call in the turn.
 * @returns The turn's usage, with no cost (the CLI reports none, and a Google
 *   login is not charged by token); `undefined` when the agent sent none.
 */
export function readUsage(raw: unknown): TurnUsage | undefined {
  const parsed = usageSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const { inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens } = parsed.data;
  return { inputTokens, outputTokens, cacheReadTokens: cachedReadTokens, cacheWriteTokens: cachedWriteTokens, costUsd: 0, billing: "subscription" };
}

const capabilitiesSchema = z.object({
  mcpCapabilities: z.object({ http: z.boolean().optional(), sse: z.boolean().optional() }).optional(),
  sessionCapabilities: z.object({ resume: z.unknown().optional() }).optional(),
  loadSession: z.boolean().optional(),
});

/**
 * ### AcpCapabilities
 *
 * What the agent said it supports in its `initialize` response.
 */
export type AcpCapabilities = { http: boolean; resume: boolean; load: boolean };

/**
 * ### readCapabilities
 *
 * @param raw - `agentCapabilities` from the `initialize` response.
 */
export function readCapabilities(raw: unknown): AcpCapabilities {
  const parsed = capabilitiesSchema.safeParse(raw);
  if (!parsed.success) return { http: false, resume: false, load: false };
  return {
    http: parsed.data.mcpCapabilities?.http === true,
    resume: parsed.data.sessionCapabilities?.resume !== undefined && parsed.data.sessionCapabilities.resume !== null,
    load: parsed.data.loadSession === true,
  };
}

const pairs = (record: Record<string, string>) => Object.entries(record).map(([name, value]) => ({ name, value }));

/**
 * ### acpMcpServers
 *
 * The session's MCP servers in ACP's shape. They are given to this session
 * only, so nothing is written to your Antigravity MCP config. Every agent
 * takes stdio servers; a remote one is left out unless the agent takes HTTP.
 */
export function acpMcpServers(servers: ReadonlyArray<McpServer>, capabilities: Pick<AcpCapabilities, "http">): Array<Record<string, unknown>> {
  return servers.flatMap((server): Array<Record<string, unknown>> => {
    if (server.transport === "stdio") return [{ name: server.name, command: server.command, args: server.args, env: pairs(server.env) }];
    return capabilities.http ? [{ type: "http", name: server.name, url: server.url, headers: pairs(server.headers) }] : [];
  });
}
