import type { BuiltInTool } from "@/features/sessions/model/AgentTools";
import type { AdapterTools } from "@/features/sessions/server/adapters/AgentAdapter";

/** The row a tool call counts toward, by the Antigravity CLI's name for the tool (see `acpToolName`). */
const ROW_OF: Record<string, BuiltInTool> = { read_file: "read", write_file: "edit", edit_file: "edit", run_command: "shell", search_web: "webSearch" };

/**
 * ### geminiTools
 *
 * The Antigravity CLI reads and edits files in the working folder and reads
 * web pages. Its shell is allowed only for a session in its own worktree,
 * and runs in the CLI's sandbox. MCP calls are recorded as `mcp__<server>__<tool>`.
 */
export const geminiTools: AdapterTools = {
  builtIn: ({ worktreeActive }) => [
    { tool: "read", available: true, note: undefined },
    { tool: "edit", available: true, note: undefined },
    { tool: "webSearch", available: true, note: undefined },
    { tool: "shell", available: worktreeActive, note: { code: worktreeActive ? "sandboxedToWorktree" : "worktreeOnly" } },
  ],
  usageKey: (name) => {
    const server = /^mcp__(.+?)__/.exec(name);
    return server === null ? (ROW_OF[name] ?? name) : `mcp:${server[1]}`;
  },
};
