import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { z } from "zod";

/**
 * ### AcpError
 *
 * A JSON-RPC error the agent answered a request with, or `code` 0 when the
 * agent's process ended before answering.
 */
export class AcpError extends Error {
  /** The JSON-RPC error code, e.g. -32000 for "Authentication required". */
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = "AcpError";
    this.code = code;
  }
}

/**
 * ### AcpHandlers
 *
 * What the agent sends without being asked.
 */
export type AcpHandlers = {
  /** A notification, such as `session/update`. */
  onNotification: (method: string, params: unknown) => void;
  /** A request, such as `session/request_permission`; its return value is the result. Throw an {@link AcpError} to refuse. */
  onRequest: (method: string, params: unknown) => Promise<unknown>;
};

/**
 * ### AcpConnection
 *
 * A running agent process that speaks the Agent Client Protocol.
 */
export type AcpConnection = {
  /** Sends a request and waits for its result; rejects with an {@link AcpError}. */
  request: (method: string, params: unknown) => Promise<unknown>;
  /** Sends a notification, such as `session/cancel`. */
  notify: (method: string, params: unknown) => void;
  /** Ends the process. */
  close: () => void;
};

const messageSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

/** The most of the agent's stderr kept to explain a process that died. */
const STDERR_KEPT = 2000;

/**
 * ### connectAcp
 *
 * Starts an agent and talks JSON-RPC 2.0 with it, one message per line, over
 * its stdin and stdout, as ACP defines. A line that is not a message is
 * skipped. When the process ends, every request still waiting is rejected
 * with what the agent wrote to stderr.
 *
 * @param launch - The command to run and where.
 */
export function connectAcp(launch: { command: string; args: Array<string>; cwd: string }, handlers: AcpHandlers): AcpConnection {
  const child = spawn(launch.command, launch.args, { cwd: launch.cwd, stdio: ["pipe", "pipe", "pipe"] });
  const waiting = new Map<number, { resolve: (result: unknown) => void; reject: (error: AcpError) => void }>();
  let nextId = 1;
  let stderr = "";
  let ended: AcpError | undefined;

  const end = (reason: string) => {
    if (ended !== undefined) return;
    const detail = stderr.trim();
    ended = new AcpError(0, detail === "" ? reason : `${reason}: ${detail}`);
    for (const { reject } of waiting.values()) reject(ended);
    waiting.clear();
  };
  const send = (message: Record<string, unknown>) => {
    if (ended === undefined && child.stdin.writable) child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  };

  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_KEPT);
  });
  // A write after the agent has gone would otherwise be an unhandled error.
  child.stdin.on("error", () => undefined);
  child.on("error", (error) => end(error.message));
  child.on("close", (code) => end(`The agent process ended (exit code ${code ?? "none"})`));

  createInterface({ input: child.stdout }).on("line", (line) => {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      return;
    }
    const parsed = messageSchema.safeParse(json);
    if (!parsed.success) return;
    const { id, method, params, result, error } = parsed.data;
    if (method === undefined) {
      const pending = typeof id === "number" ? waiting.get(id) : undefined;
      if (pending === undefined || typeof id !== "number") return;
      waiting.delete(id);
      if (error === undefined) pending.resolve(result);
      else pending.reject(new AcpError(error.code, error.message));
      return;
    }
    if (id === undefined) {
      handlers.onNotification(method, params);
      return;
    }
    handlers.onRequest(method, params).then(
      (answer) => send({ id, result: answer }),
      (refusal: unknown) => send({ id, error: refusal instanceof AcpError ? { code: refusal.code, message: refusal.message } : { code: -32603, message: "Internal error" } }),
    );
  });

  return {
    request: (method, params) =>
      new Promise((resolve, reject) => {
        if (ended !== undefined) return reject(ended);
        const id = nextId++;
        waiting.set(id, { resolve, reject });
        send({ id, method, params });
      }),
    notify: (method, params) => send({ method, params }),
    close: () => {
      child.stdin.end();
      child.kill();
    },
  };
}
