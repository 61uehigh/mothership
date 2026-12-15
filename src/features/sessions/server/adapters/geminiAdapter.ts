import { realpathSync } from "node:fs";
import { z } from "zod";
import type { AgentEvent, TurnUsage } from "@/features/sessions/model/AgentEvents";
import { AcpError, connectAcp } from "@/features/sessions/server/adapters/acpConnection";
import type { AgentAdapter, AgentRequest } from "@/features/sessions/server/adapters/AgentAdapter";
import { AcpTurnEvents, acpMcpServers, permissionAnswer, pickLevel, pickModel, readCapabilities, readConfigOptions, readUsage, type AcpConfigOption, type AcpRefusal, type AcpSessionLimits } from "@/features/sessions/server/adapters/geminiAcp";
import { geminiTools } from "@/features/sessions/server/adapters/geminiTools";
import { errorMessage } from "@/lib/errors";
import { agyCommand } from "@/platform/agentBinaries";

/** How long a stopped turn's process gets to cancel cleanly before it is ended. */
const CANCEL_GRACE_MS = 1500;

/** JSON-RPC "Method not found", for what this client does not offer (reading files or running terminals for the agent). */
const METHOD_NOT_FOUND = -32601;

/**
 * The Antigravity CLI ends the turn when a call is refused, before the agent
 * can answer. The turn is then carried on with a note about the refusal, at
 * most this many times.
 */
const MAX_REFUSALS = 3;

/** What the agent is told about a refused call, by reason. */
const REFUSAL_NOTES: Record<AcpRefusal, string> = {
  "mcp-server": "this session was not given that MCP server",
  "outside-folder": "this session works only in its own folder, and that call names a file outside it",
  "no-shell": "this session has no shell; only a session working in its own worktree can run commands",
  "leaves-sandbox": "commands run inside the sandbox only",
  "not-offered": "that tool is not offered in this session",
};

const refusalNote = (refused: { tool: string; why: AcpRefusal }) =>
  `Your call to ${refused.tool} was refused, which ended your turn before you could answer: ${REFUSAL_NOTES[refused.why]}. Do not try it again or work around it. Carry on with what you can do, and say in your answer what you could not do.`;

function addUsage(sum: TurnUsage | undefined, more: TurnUsage | undefined): TurnUsage | undefined {
  if (sum === undefined || more === undefined) return sum ?? more;
  return { ...sum, inputTokens: sum.inputTokens + more.inputTokens, outputTokens: sum.outputTokens + more.outputTokens, cacheReadTokens: sum.cacheReadTokens + more.cacheReadTokens, cacheWriteTokens: sum.cacheWriteTokens + more.cacheWriteTokens };
}

const sessionSchema = z.object({ sessionId: z.string().optional(), configOptions: z.unknown().optional() });
const promptSchema = z.object({ stopReason: z.string(), usage: z.unknown().optional() });

/** What the session may do. The agent names files by their real path, so the folder is given both ways. */
function limits(request: AgentRequest): AcpSessionLimits {
  const folders = [request.workingDirectory];
  try {
    const real = realpathSync(request.workingDirectory);
    if (real !== request.workingDirectory) folders.push(real);
  } catch {
    // A folder that is gone: the turn fails on its own when the agent starts there.
  }
  return { folders, allowShell: request.allowShell, mcpServers: request.mcpServers.map((server) => server.name) };
}

/**
 * ### AcpLaunch
 *
 * The agent process a turn talks to; the working directory is added per turn.
 */
export type AcpLaunch = { command: string; args: Array<string> };

/** Sets one session option and returns the options as they are afterwards (choosing a model changes its thinking levels). */
async function setOption(acp: ReturnType<typeof connectAcp>, sessionId: string, configId: string, value: string, before: Array<AcpConfigOption> | undefined): Promise<Array<AcpConfigOption> | undefined> {
  const answer = sessionSchema.safeParse(await acp.request("session/set_config_option", { sessionId, configId, value }));
  return (answer.success ? readConfigOptions(answer.data.configOptions) : undefined) ?? before;
}

/** One turn; resolves when it is over, having reported everything through `emit`. */
async function drive(request: AgentRequest, launch: AcpLaunch, emit: (event: AgentEvent) => void): Promise<void> {
  const events = new AcpTurnEvents();
  const allowed = limits(request);
  // Loading a session replays its history as updates; only what follows this turn's prompt is the turn.
  let prompted = false;
  // The last call refused in the current round, and how much the agent had said by then.
  const round: { refused: { tool: string; why: AcpRefusal; chunks: number } | undefined } = { refused: undefined };
  // Read through a function: the refusal is set from a callback while the prompt is awaited.
  const refusedThisRound = () => round.refused;
  const acp = connectAcp(
    { ...launch, cwd: request.workingDirectory },
    {
      onNotification: (method, params) => {
        if (method === "session/update" && prompted) events.update(params).forEach(emit);
      },
      onRequest: async (method, params) => {
        if (method === "session/request_permission") {
          const permission = permissionAnswer(params, allowed);
          if (permission.refused !== undefined) round.refused = { ...permission.refused, chunks: events.chunks };
          return permission.answer;
        }
        throw new AcpError(METHOD_NOT_FOUND, `Method not found: ${method}`);
      },
    },
  );
  let sessionId = request.sessionRef;
  const cancel = () => {
    if (sessionId !== undefined) acp.notify("session/cancel", { sessionId });
    setTimeout(() => acp.close(), CANCEL_GRACE_MS).unref();
  };
  request.signal.addEventListener("abort", cancel, { once: true });
  const fail = (reason: string) => emit({ type: "error", message: `Gemini run failed: ${reason}`, failure: { code: "run-failed", provider: "gemini", reason } });

  try {
    const initialized = z.object({ agentCapabilities: z.unknown().optional() }).safeParse(
      await acp.request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "mothership", version: "1" } }),
    );
    const capabilities = readCapabilities(initialized.success ? initialized.data.agentCapabilities : undefined);
    const place = { cwd: request.workingDirectory, mcpServers: acpMcpServers(request.mcpServers, capabilities) };
    // Resuming reopens the conversation without replaying it; loading is for an agent that cannot.
    const opened = sessionSchema.safeParse(
      request.sessionRef === undefined ? await acp.request("session/new", place) : await acp.request(capabilities.resume ? "session/resume" : "session/load", { sessionId: request.sessionRef, ...place }),
    );
    if (sessionId === undefined) {
      sessionId = opened.success ? opened.data.sessionId : undefined;
      if (sessionId === undefined) return fail("The agent did not name the new session");
      emit({ type: "session", ref: sessionId });
    }

    let options = opened.success ? readConfigOptions(opened.data.configOptions) : undefined;
    let level: string | undefined = request.effort;
    if (request.model !== undefined) {
      const model = pickModel(options?.find((option) => option.id === "model"), request.model);
      if ("missing" in model) return fail(`Model "${request.model}" is not offered. Offered: ${model.missing.join(", ")}`);
      options = await setOption(acp, sessionId, "model", model.value, options);
      level ??= model.level;
    }
    // A level the model does not have keeps the model's own default.
    const levelValue = level === undefined ? undefined : pickLevel(options?.find((option) => option.id === "thought_level"), level);
    if (levelValue !== undefined) await setOption(acp, sessionId, "thought_level", levelValue, options);

    if (request.signal.aborted) return;
    prompted = true;
    let text = request.prompt;
    let usage: TurnUsage | undefined;
    for (let refusals = 0; ; refusals += 1) {
      round.refused = undefined;
      const answer = promptSchema.safeParse(await acp.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }));
      events.finish().forEach(emit);
      if (request.signal.aborted) break;
      usage = addUsage(usage, answer.success ? readUsage(answer.data.usage) : undefined);
      const stopReason = answer.success ? answer.data.stopReason : "unknown";
      // A refusal the agent has not spoken after cut the turn short (see MAX_REFUSALS).
      const cut = refusedThisRound();
      if (stopReason === "end_turn" && cut !== undefined && cut.chunks === events.chunks) {
        if (refusals < MAX_REFUSALS) {
          text = refusalNote(cut);
          continue;
        }
        return fail(`It kept making a call this session does not allow (${cut.tool})`);
      }
      if (stopReason === "end_turn") emit({ type: "done", output: events.output, totals: undefined, usage });
      else fail(stopReason);
      break;
    }
  } catch (error) {
    if (request.signal.aborted) return;
    events.finish().forEach(emit);
    // Code 0: the process ended without answering (see `AcpError`).
    if (error instanceof AcpError && error.code === 0 && prompted) emit({ type: "error", message: error.message, failure: { code: "stream-ended", provider: "gemini" } });
    else fail(errorMessage(error));
  } finally {
    request.signal.removeEventListener("abort", cancel);
    acp.close();
  }
}

/**
 * ### runAcpTurn
 *
 * Executes one turn against an ACP agent started with `launch`: opens or
 * resumes the session with this session's MCP servers, sets the model and
 * thinking level, sends the prompt, and answers the agent's permission
 * requests (see `permissionAnswer`). One process per turn, ended when the
 * turn is.
 *
 * @returns Events as the adapter contract requires: ended by `done` or `error`, or nothing more once the turn is stopped.
 */
export async function* runAcpTurn(request: AgentRequest, launch: AcpLaunch): AsyncGenerator<AgentEvent> {
  const queue: Array<AgentEvent> = [];
  let wake: (() => void) | undefined;
  let over = false;
  const turn = drive(request, launch, (event) => {
    queue.push(event);
    wake?.();
  }).finally(() => {
    over = true;
    wake?.();
  });
  while (true) {
    while (queue.length > 0) yield queue.shift() as AgentEvent;
    if (over) break;
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
  }
  await turn;
}

/**
 * ### geminiAdapter
 *
 * Runs Gemini models through Google's Antigravity CLI as an ACP server
 * (`agy acp`), with its terminal sandbox on. It uses the CLI's own login
 * (`agy login`). The CLI's headless mode (`agy -p`) is not used, because it
 * can only take MCP servers from files in your home or the working folder.
 */
export const geminiAdapter: AgentAdapter = {
  kind: "gemini",
  tools: geminiTools,
  run: (request) => runAcpTurn(request, { command: agyCommand(), args: ["acp", "--sandbox"] }),
};
