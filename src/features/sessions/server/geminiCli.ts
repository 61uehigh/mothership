import { execFile } from "node:child_process";
import type { ModelOption } from "@/features/sessions/model/Lead";
import type { CheckResult } from "@/features/settings/model/Settings";
import { MODEL_LEVEL_SUFFIX } from "@/features/sessions/server/adapters/geminiAcp";
import { agyCommand } from "@/platform/agentBinaries";
import { isMissingBinary } from "@/platform/cli";

/** How long an answer from the CLI is reused: the lead picker and Settings both ask on every open. */
const LOGIN_FRESH_MS = 20_000;
const MODELS_FRESH_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;

type Ran = { exit: number; stdout: string; stderr: string } | { missing: true } | { failed: string };

/** Runs the Antigravity CLI and reports how it ended, never throwing. */
function agy(args: Array<string>): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(agyCommand(), args, { timeout: TIMEOUT_MS, maxBuffer: 1_000_000 }, (error, stdout, stderr) => {
      if (error === null) return resolve({ exit: 0, stdout, stderr });
      if (isMissingBinary(error)) return resolve({ missing: true });
      // A command that ran and exited non-zero has a numeric code; anything else (a timeout, a signal) did not finish.
      resolve(typeof error.code === "number" ? { exit: error.code, stdout, stderr } : { failed: error.message });
    });
  });
}

const cache = globalThis as typeof globalThis & {
  __mothershipGeminiLogin?: { at: number; check: CheckResult };
  __mothershipGeminiModels?: { at: number; models: Array<ModelOption> };
};

/**
 * ### geminiCheck
 *
 * Whether Gemini agents can run: the Antigravity CLI is installed and signed
 * in. Asks the CLI itself (`agy login --status`: 0 when signed in, 1 when
 * not), so no credential is read.
 */
export async function geminiCheck(): Promise<CheckResult> {
  const cached = cache.__mothershipGeminiLogin;
  if (cached !== undefined && Date.now() - cached.at < LOGIN_FRESH_MS) return cached.check;
  const ran = await agy(["login", "--status"]);
  const check: CheckResult =
    "missing" in ran
      ? { ready: false, reason: "not-installed", fix: "install" }
      : "failed" in ran
        ? { ready: false, reason: "failed", error: ran.failed }
        : ran.exit === 0
          ? { ready: true, reason: "login" }
          : ran.exit === 1
            ? { ready: false, reason: "not-logged-in", fix: "login" }
            : { ready: false, reason: "failed", error: ran.stderr.trim() || `agy login --status exited with ${ran.exit}` };
  cache.__mothershipGeminiLogin = { at: Date.now(), check };
  return check;
}

/**
 * ### parseAgyModels
 *
 * Reads what `agy models` prints: one line per model and thinking level, its
 * id, a tab (or a run of spaces), then its name
 * (`gemini-4-neon-high<tab>Gemini 4 Neon (High)`). The level is chosen
 * separately as a session's effort, so each model is listed once, without it.
 *
 * @returns The models in the order first listed; other lines are skipped.
 */
export function parseAgyModels(output: string): Array<ModelOption> {
  const models = new Map<string, string>();
  for (const line of output.split("\n")) {
    const listed = /^\s*([a-z0-9][\w.-]*)(?:\t+| {2,})\s*(\S.*?)\s*$/.exec(line);
    if (listed === null) continue;
    const level = MODEL_LEVEL_SUFFIX.exec(listed[1]);
    const id = level === null ? listed[1] : listed[1].slice(0, level.index);
    // "Gemini 4 Neon (High)" without its level; a name in another form is kept whole.
    const label = level === null ? listed[2] : listed[2].replace(new RegExp(`\\s*\\(${level[1]}\\)$`, "i"), "");
    if (!models.has(id)) models.set(id, label);
  }
  return [...models].map(([id, label]) => ({ id, label }));
}

/**
 * ### geminiModels
 *
 * @returns The models your Antigravity account offers; empty when the CLI is missing, signed out, or slow to answer.
 */
export async function geminiModels(): Promise<Array<ModelOption>> {
  const cached = cache.__mothershipGeminiModels;
  if (cached !== undefined && Date.now() - cached.at < (cached.models.length > 0 ? MODELS_FRESH_MS : LOGIN_FRESH_MS)) return cached.models;
  const ran = await agy(["models"]);
  const models = "exit" in ran && ran.exit === 0 ? parseAgyModels(ran.stdout) : [];
  cache.__mothershipGeminiModels = { at: Date.now(), models };
  return models;
}
