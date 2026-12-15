import type { DatabaseSync } from "node:sqlite";
import type { Agent, AgentLink, AgentOrigin, AgentStatus, Worktree } from "@/features/sessions/model/Agent";
import { optionalString, toAgent } from "@/features/sessions/server/store/rows";

/**
 * ### AgentRepository
 *
 * Agents' rows: profile, status, worktree, and settings.
 */
export class AgentRepository {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /**
   * ### insert
   *
   * @param agent - A new agent; its id must be unused.
   * @param controlToken - Secret the agent's mothership MCP server authenticates with.
   * @param briefing - Text for the agent's first-turn briefing from whoever created it (see {@link AgentRepository.briefing}).
   */
  insert(agent: Agent, controlToken: string, briefing: string | undefined = undefined): void {
    this.#db
      .prepare(
        `INSERT INTO agents (id, name, role, provider, model, effort, parent_id, status, session_ref,
           working_directory, mcp, created_at, last_activity_at, control_token, status_note, links, worktree, compare_group,
           archived_at, allow_git, stopped_by_restart, suggestion, origin, team_id, briefing)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        agent.id,
        agent.name,
        agent.role ?? null,
        agent.provider,
        agent.model ?? null,
        agent.effort ?? null,
        agent.parentId ?? null,
        agent.status,
        agent.sessionRef ?? null,
        agent.workingDirectory,
        agent.mcp === undefined ? null : JSON.stringify(agent.mcp),
        agent.createdAt,
        agent.lastActivityAt,
        controlToken,
        agent.statusNote ?? null,
        JSON.stringify(agent.links),
        agent.worktree === undefined ? null : JSON.stringify(agent.worktree),
        agent.compareGroup ?? null,
        agent.archivedAt ?? null,
        agent.allowGit ? 1 : 0,
        agent.stoppedByRestart ? 1 : 0,
        agent.suggestion ?? null,
        agent.origin ?? null,
        agent.teamId ?? null,
        briefing ?? null,
      );
  }

  /**
   * ### briefing
   *
   * Kept off {@link Agent} because only the first turn's prompt reads it; the
   * browser never needs it with every live update.
   *
   * @returns The briefing text the agent was created with, or `undefined` when it has none (or does not exist).
   */
  briefing(id: string): string | undefined {
    return optionalString(this.#db.prepare("SELECT briefing FROM agents WHERE id = ?").get(id)?.briefing);
  }

  /**
   * ### setArchived
   *
   * @returns The updated agent.
   * @throws Error When the agent does not exist.
   */
  setArchived(id: string, archived: boolean): Agent {
    const current = this.get(id);
    if (current === undefined) throw new Error(`Unknown agent ${id}`);
    const archivedAt = archived ? Date.now() : undefined;
    this.#db.prepare("UPDATE agents SET archived_at = ? WHERE id = ?").run(archivedAt ?? null, id);
    return { ...current, archivedAt };
  }

  /**
   * ### setWorktreeState
   *
   * A worktree that is no longer active also takes the agent's suggested next
   * prompt with it: the session can no longer be sent one.
   *
   * @returns The updated agent.
   * @throws Error When the agent does not exist or has no worktree.
   */
  setWorktreeState(id: string, state: Worktree["state"]): Agent {
    const current = this.get(id);
    if (current?.worktree === undefined) throw new Error(`Agent ${id} has no worktree`);
    const worktree = { ...current.worktree, state };
    const lastActivityAt = Date.now();
    const suggestion = state === "active" ? current.suggestion : undefined;
    this.#db
      .prepare("UPDATE agents SET worktree = ?, last_activity_at = ?, suggestion = ? WHERE id = ?")
      .run(JSON.stringify(worktree), lastActivityAt, suggestion ?? null, id);
    return { ...current, worktree, lastActivityAt, suggestion };
  }

  /**
   * ### updateProfile
   *
   * Sets the agent's own status note and/or links, and bumps `lastActivityAt`.
   *
   * @returns The updated agent.
   * @throws Error When the agent does not exist.
   */
  updateProfile(id: string, patch: { statusNote?: string; links?: Array<AgentLink> }): Agent {
    const current = this.get(id);
    if (current === undefined) throw new Error(`Unknown agent ${id}`);
    const next = { ...current, ...patch, lastActivityAt: Date.now() };
    this.#db
      .prepare("UPDATE agents SET status_note = ?, links = ?, last_activity_at = ? WHERE id = ?")
      .run(next.statusNote ?? null, JSON.stringify(next.links), next.lastActivityAt, id);
    return next;
  }

  /**
   * ### get
   *
   * @returns The agent, or `undefined` if no agent has this id.
   */
  get(id: string): Agent | undefined {
    const row = this.#db.prepare("SELECT * FROM agents WHERE id = ?").get(id);
    return row === undefined ? undefined : toAgent(row);
  }

  /**
   * ### list
   *
   * @returns Every agent, oldest first.
   */
  list(): Array<Agent> {
    return this.#db.prepare("SELECT * FROM agents ORDER BY created_at, rowid").all().map(toAgent);
  }

  /**
   * ### withOrigin
   *
   * @returns The oldest agent mothership started for `origin`, or `undefined` when there is none.
   */
  withOrigin(origin: AgentOrigin): Agent | undefined {
    const row = this.#db.prepare("SELECT * FROM agents WHERE origin = ? ORDER BY created_at, rowid LIMIT 1").get(origin);
    return row === undefined ? undefined : toAgent(row);
  }

  /**
   * ### startAfresh
   *
   * Forgets the agent's provider conversation, so its next turn starts a new
   * one from the briefing, and applies the settings that turn should run
   * with. Its messages and events are kept.
   *
   * @param settings - The backend, model, effort, and MCP servers from now on, and the briefing its next first turn gets.
   * @returns The updated agent.
   * @throws Error When the agent does not exist.
   */
  startAfresh(id: string, settings: Pick<Agent, "provider" | "model" | "effort" | "mcp"> & { briefing: string | undefined }): Agent {
    const current = this.get(id);
    if (current === undefined) throw new Error(`Unknown agent ${id}`);
    this.#db
      .prepare("UPDATE agents SET session_ref = NULL, provider = ?, model = ?, effort = ?, mcp = ?, briefing = ?, suggestion = NULL WHERE id = ?")
      .run(settings.provider, settings.model ?? null, settings.effort ?? null, settings.mcp === undefined ? null : JSON.stringify(settings.mcp), settings.briefing ?? null, id);
    return { ...current, sessionRef: undefined, provider: settings.provider, model: settings.model, effort: settings.effort, mcp: settings.mcp, suggestion: undefined };
  }

  /**
   * ### update
   *
   * Applies a status and/or session change and bumps `lastActivityAt`. A new
   * status clears `stoppedByRestart` unless the patch sets it.
   *
   * @returns The updated agent.
   * @throws Error When the agent does not exist.
   */
  update(id: string, patch: { status?: AgentStatus; sessionRef?: string; stoppedByRestart?: boolean }): Agent {
    const current = this.get(id);
    if (current === undefined) throw new Error(`Unknown agent ${id}`);
    const stoppedByRestart = patch.status === undefined ? current.stoppedByRestart : patch.stoppedByRestart === true;
    const now = Date.now();
    this.#db
      .prepare("UPDATE agents SET status = ?, session_ref = ?, stopped_by_restart = ?, last_activity_at = ? WHERE id = ?")
      .run(patch.status ?? current.status, patch.sessionRef ?? current.sessionRef ?? null, stoppedByRestart ? 1 : 0, now, id);
    return { ...current, ...patch, stoppedByRestart, lastActivityAt: now };
  }

  /**
   * ### setSuggestion
   *
   * Sets or clears the next prompt the agent suggests. Does not count as activity.
   *
   * @returns The updated agent.
   * @throws Error When the agent does not exist.
   */
  setSuggestion(id: string, suggestion: string | undefined): Agent {
    const current = this.get(id);
    if (current === undefined) throw new Error(`Unknown agent ${id}`);
    this.#db.prepare("UPDATE agents SET suggestion = ? WHERE id = ?").run(suggestion ?? null, id);
    return { ...current, suggestion };
  }

  /**
   * ### setAllowGit
   *
   * @returns The updated agent.
   */
  setAllowGit(id: string, allowed: boolean): Agent {
    this.#db.prepare("UPDATE agents SET allow_git = ? WHERE id = ?").run(allowed ? 1 : 0, id);
    const agent = this.get(id);
    if (agent === undefined) throw new Error(`Unknown agent ${id}`);
    return agent;
  }

  /**
   * ### interruptRunning
   *
   * Marks agents left `running` by a previous server process as `interrupted`
   * by a restart (it stopped without recording them: a crash, a kill). Call once
   * at startup, before any turn begins.
   *
   * @returns How many agents were marked.
   */
  interruptRunning(): number {
    const result = this.#db.prepare("UPDATE agents SET status = 'interrupted', stopped_by_restart = 1 WHERE status = 'running'").run();
    return Number(result.changes);
  }

  /**
   * ### countChildren
   *
   * @returns How many agents `parentId` created.
   */
  countChildren(parentId: string): number {
    const row = this.#db.prepare("SELECT COUNT(*) AS n FROM agents WHERE parent_id = ?").get(parentId);
    return Number(row?.n ?? 0);
  }
}
