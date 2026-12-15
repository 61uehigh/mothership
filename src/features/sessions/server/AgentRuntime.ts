import { randomBytes, randomUUID } from "node:crypto";
import type { Agent, AgentEventRecord, AgentLink, AgentMessage, AgentOrigin, AgentQuestion, LiveUpdate, MessageKind, TurnUsageRecord } from "@/features/sessions/model/Agent";
import { type AgentKind, type Effort, AGENT_CAPABILITIES, kindsWith, namesOf } from "@/features/sessions/model/AgentEvents";
import type { AgentStore } from "@/features/sessions/server/AgentStore";
import { repoRoot } from "@/platform/git";
import { folderProblem } from "@/platform/folders";
import { HttpError } from "@/platform/http/HttpError";
import { RuntimeLimitError } from "@/features/sessions/server/runtime/RuntimeLimitError";
import { truncateReport, TurnScheduler } from "@/features/sessions/server/runtime/TurnScheduler";
import type { McpConfig } from "@/platform/mcp/mcpConfig";
import { QuestionDesk } from "@/features/sessions/server/runtime/QuestionDesk";
import { WorktreeOperations } from "@/features/sessions/server/runtime/WorktreeOperations";
import type { HistoryItem, ImportableSession } from "@/features/sessions/model/Import";
import { nativeSubagents, type NativeSubagent } from "@/features/sessions/model/Subagents";
import { continuationPlan, continueMessage, restartRoots } from "@/features/sessions/model/Restart";
import { type CompareAttempt, compareAttemptNames } from "@/features/sessions/model/Compare";
import { createAllOrNone } from "@/features/sessions/server/runtime/createAllOrNone";

/** A human-created agent is depth 0; its sub-agents 1, and so on. */
const MAX_DEPTH = 3;
const MAX_CHILDREN_PER_AGENT = 8;
/** Circuit breaker for agent-to-agent messages, per sender → recipient pair. */
const MESSAGE_LIMIT = { count: 20, windowMs: 10 * 60_000 };

/**
 * ### NewAgent
 *
 * Input for {@link AgentRuntime.createAgent}.
 */
export type NewAgent = {
  name: string;
  role: string | undefined;
  provider: AgentKind;
  model: string | undefined;
  effort: Effort | undefined;
  parentId: string | undefined;
  mcp: Array<string> | undefined;
  /** Sent as the first message when non-empty. */
  initialMessage: string | undefined;
  /** Directory to work in; `undefined` uses the default folder. */
  repo: string | undefined;
  /** Work in a new git worktree of `repo` instead of in `repo` itself. */
  worktree: boolean;
  /** Groups agents trying the same task for comparison. */
  compareGroup: string | undefined;
  /** Let it run `git` (see `Agent.allowGit`); off when omitted. */
  allowGit?: boolean;
  /** See `Agent.origin`; `undefined` when omitted. */
  origin?: AgentOrigin;
  /** See `Agent.teamId`; `undefined` when omitted. */
  teamId?: string;
  /**
   * Text added to the agent's first-turn briefing under a heading of its own,
   * e.g. what its team is for and what the team has learned. Stored with the
   * session, so it is still there when the first turn starts after a restart.
   */
  briefing?: string;
};

/**
 * ### AgentSummary
 *
 * What an agent sees about another agent through the mothership tools.
 */
export type AgentSummary = Pick<
  Agent,
  "id" | "name" | "role" | "provider" | "model" | "status" | "parentId" | "statusNote" | "links"
> & {
  /** Output of the agent's most recent finished turn, truncated. */
  lastOutput: string | undefined;
  queuedMessages: number;
};

/**
 * ### RuntimeEnvironment
 *
 * What the runtime takes from the app around it, so it never reaches for
 * settings, usage tracking, or file locations itself.
 */
export type RuntimeEnvironment = {
  /** The MCP config with your Settings choices applied, read at the start of each turn. */
  mcpConfig: () => Promise<McpConfig>;
  /** Receives Claude's usage limits as turns report them. */
  onRateLimit: (info: unknown) => void;
  /** Path of the script agents run as their mothership MCP server. */
  controlScript: string;
  /** Whether agents suggest your next prompt after a turn (a Settings choice), read at the start of each turn and before a suggestion is kept. */
  promptSuggestions: () => Promise<boolean>;
};

/**
 * ### RuntimeDependencies
 *
 * What the composition root builds the runtime from; it reaches for nothing
 * else (see {@link RuntimeEnvironment}).
 */
export type RuntimeDependencies = {
  /** Persistence; agents it reports as `running` become `interrupted`. */
  store: AgentStore;
  /** The folder a new session works in when none is given (read on each use, so a change in Settings applies at once). */
  defaultFolder: () => Promise<string>;
  /** Where agent worktrees are created. */
  worktreesDir: string;
  /** Where agents' mothership MCP servers reach this app. */
  baseUrl: string;
  environment: RuntimeEnvironment;
  /** Whether sessions stopped by a restart continue on their own when the runtime starts (Settings → Agents); off when omitted. */
  autoContinue?: () => Promise<boolean>;
};

/**
 * ### RunningTurn
 *
 * A session whose turn is in progress, as `GET /api/agents/running` lists it.
 *
 * @property lead - The name of the session it works for, for a sub-agent.
 */
export type RunningTurn = { id: string; name: string; lead: string | undefined };

/**
 * ### AgentRuntime
 *
 * The façade routes use (the composition root builds the one instance). It
 * creates agents and answers the operations humans and agents perform, and
 * delegates the rest:
 * - {@link TurnScheduler}: message queues and the turn loop.
 * - {@link WorktreeOperations}: diff, merge, discard, and delete, which hold an
 *   agent exclusively and coordinate with the scheduler.
 * - {@link QuestionDesk}: questions to you and command approvals.
 *
 * Every state change is broadcast as a {@link LiveUpdate}.
 */
export class AgentRuntime {
  readonly #store: AgentStore;
  readonly #scheduler: TurnScheduler;
  readonly #worktrees: WorktreeOperations;
  readonly #questions: QuestionDesk;
  /** Sub-agents being created, by parent, so parallel spawns can't exceed the limit. */
  readonly #spawning = new Map<string, number>();
  readonly #listeners = new Set<(update: LiveUpdate) => void>();
  readonly #messageLog = new Map<string, Array<number>>();
  readonly #defaultFolder: () => Promise<string>;

  constructor({ store, defaultFolder, worktreesDir, baseUrl, environment, autoContinue }: RuntimeDependencies) {
    this.#store = store;
    this.#defaultFolder = defaultFolder;
    const emit = (update: LiveUpdate) => this.#emit(update);
    // The scheduler asks the worktree service lazily; both exist before any turn runs.
    this.#scheduler = new TurnScheduler({
      ...environment,
      store,
      emit,
      baseUrl,
      isBusy: (id) => this.#worktrees.isBusy(id),
      approve: (agentId, action, signal) => this.#questions.approve(agentId, action, signal),
    });
    this.#questions = new QuestionDesk({
      questions: store.questions,
      emit,
      subscribe: (listener) => this.subscribe(listener),
      canTakeWork: (agentId) => this.#scheduler.canTakeWork(agentId),
      tell: (agentId, text) => this.sendMessage(agentId, text, undefined, "system"),
    });
    this.#worktrees = new WorktreeOperations({ store, scheduler: this.#scheduler, emit, worktreesDir });
    store.agents.interruptRunning();
    this.#scheduler.resume();
    void (autoContinue?.() ?? Promise.resolve(false)).then(
      (on) => {
        if (on) for (const id of restartRoots(store.agents.list())) this.continueAfterRestart(id);
      },
      (error: unknown) => console.error("[mothership] could not continue sessions stopped by the restart", error),
    );
  }

  /**
   * ### subscribe
   *
   * @param listener - Called for every update until the returned function is called.
   * @returns Unsubscribe function.
   */
  subscribe(listener: (update: LiveUpdate) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * ### snapshot
   *
   * @returns All agents and messages, plus open and recent questions, for the initial page load.
   */
  snapshot(): { agents: Array<Agent>; messages: Array<AgentMessage>; questions: Array<AgentQuestion> } {
    return {
      agents: this.#store.agents.list(),
      messages: this.#store.messages.list(undefined),
      questions: this.#store.questions.list(),
    };
  }

  /**
   * ### get
   *
   * One row read, without history; use it for existence checks.
   *
   * @returns The agent, or `undefined` if it does not exist.
   */
  get(id: string): Agent | undefined {
    return this.#store.agents.get(id);
  }

  /**
   * ### detail
   *
   * @returns One agent's full history, or `undefined` if it does not exist.
   */
  detail(id: string): { agent: Agent; messages: Array<AgentMessage>; events: Array<AgentEventRecord> } | undefined {
    const agent = this.#store.agents.get(id);
    if (agent === undefined) return undefined;
    return { agent, messages: this.#store.messages.list(id), events: this.#store.events.list(id) };
  }

  /**
   * ### createAgent
   *
   * @param initialSender - Who the first message is from; an agent here gets
   *   the new agent's result reported back.
   * @returns The created agent.
   * @throws Error When `parentId` names an unknown agent.
   * @throws {@link HttpError} (400, `folder-not-absolute` or `folder-missing`) When `repo`, or the default folder, is not an existing folder.
   * @throws `GitError` When a worktree is requested but `repo` is not a git repository.
   */
  async createAgent(input: NewAgent, initialSender: string | undefined = undefined): Promise<Agent> {
    if (input.parentId !== undefined && this.#store.agents.get(input.parentId) === undefined) {
      throw new Error(`Unknown parent agent ${input.parentId}`);
    }
    const repo = input.repo ?? (await this.#defaultFolder());
    // Turns only start in a folder that exists, so a session made without one would wait forever without a word.
    const problem = await folderProblem(repo);
    if (problem !== undefined) throw new HttpError(problem === "folder-missing" ? `No folder at ${repo}` : `Use a full path to a folder, not ${repo}`, 400, problem);
    const worktree = input.worktree ? await this.#worktrees.create(repo, input.name) : undefined;
    const now = Date.now();
    const agent: Agent = {
      id: randomUUID(),
      name: input.name,
      role: input.role,
      provider: input.provider,
      model: input.model,
      effort: input.effort,
      parentId: input.parentId,
      status: "idle",
      sessionRef: undefined,
      workingDirectory: worktree?.path ?? repo,
      mcp: input.mcp,
      createdAt: now,
      lastActivityAt: now,
      statusNote: undefined,
      links: [],
      worktree,
      compareGroup: input.compareGroup,
      archivedAt: undefined,
      allowGit: input.allowGit === true && AGENT_CAPABILITIES[input.provider].gitAccess,
      stoppedByRestart: false,
      suggestion: undefined,
      origin: input.origin,
      teamId: input.teamId,
    };
    try {
      this.#store.agents.insert(agent, randomBytes(24).toString("hex"), input.briefing?.trim() || undefined);
    } catch (error) {
      if (worktree !== undefined) await this.#worktrees.abandon(worktree);
      throw error;
    }
    this.#emit({ type: "agent", agent });
    if (input.initialMessage !== undefined && input.initialMessage.trim() !== "") {
      this.sendMessage(agent.id, input.initialMessage, initialSender);
    }
    return agent;
  }

  /**
   * ### compare
   *
   * Starts the same task on several sessions, each in its own worktree of
   * `repo`, grouped for side-by-side comparison. You later merge one; the
   * others are discarded.
   *
   * Sessions are created one at a time because each worktree touches the same
   * repository, and the task is sent only once every attempt exists, so a
   * failure deletes the ones made so far and leaves nothing running.
   *
   * @returns The group id and the sessions, in the order of `attempts`.
   * @throws `GitError` When `repo` is not a git repository.
   */
  async compare(input: {
    name: string;
    task: string;
    role: string | undefined;
    mcp: Array<string> | undefined;
    repo: string | undefined;
    attempts: ReadonlyArray<CompareAttempt>;
  }): Promise<{ group: string; agents: Array<Agent> }> {
    const group = randomUUID();
    const names = compareAttemptNames(input.name, input.attempts);
    const agents = await createAllOrNone(
      input.attempts,
      (attempt, index) =>
        this.createAgent({
          name: names[index],
          role: input.role,
          provider: attempt.provider,
          model: attempt.model,
          effort: attempt.effort,
          parentId: undefined,
          mcp: input.mcp,
          initialMessage: undefined,
          repo: input.repo,
          worktree: true,
          compareGroup: group,
        }),
      (agent) => this.deleteAgent(agent.id),
      (created) => {
        for (const agent of created) this.sendMessage(agent.id, input.task, undefined);
      },
    );
    return { group, agents };
  }

  /**
   * ### nativeSubagents
   *
   * @returns The sub-agents each session's provider ran on its own (Claude's
   *   Agent tool), by session id; sessions without any are left out.
   */
  nativeSubagents(): Record<string, Array<NativeSubagent>> {
    const byAgent = new Map<string, Array<AgentEventRecord>>();
    for (const record of this.#store.events.subagentEvents()) byAgent.set(record.agentId, [...(byAgent.get(record.agentId) ?? []), record]);
    const out: Record<string, Array<NativeSubagent>> = {};
    for (const [agentId, events] of byAgent) {
      out[agentId] = nativeSubagents(events, this.#store.agents.get(agentId)?.status === "running");
    }
    return out;
  }

  /**
   * ### importedAs
   *
   * Two sessions on one provider thread would build on each other's turns and
   * write to it at once; a provider that forks imports gives each import its
   * own copy, so only one that cannot fork is looked up.
   *
   * @param sessionRef - The provider's session (thread) id.
   * @returns The session that already continues `sessionRef`, or `undefined`.
   */
  importedAs(provider: ImportableSession["provider"], sessionRef: string): Agent | undefined {
    if (AGENT_CAPABILITIES[provider].forksImports) return undefined;
    return this.#store.agents.list().find((agent) => agent.provider === provider && agent.sessionRef === sessionRef);
  }

  /**
   * ### importSession
   *
   * Brings a Claude Code or Codex session from this Mac into mothership as a
   * lead session that continues it. A provider that can fork (Claude) was
   * forked first, so the original stays untouched; otherwise the same thread
   * continues (avoid using it in both places at once). The earlier
   * conversation is copied in as read-only history, ended by an `imported`
   * note; the next message you send starts the first mothership turn, with
   * mothership's briefing.
   *
   * @param session - From `listImportable`.
   * @param history - From the session's import source (see `importSession` in `sessionImport`).
   * @param sessionRef - The session to resume: the fork for Claude, the thread id for Codex.
   * @returns The new session.
   * @throws {@link HttpError} 409 (`already-imported`) When the provider
   *   cannot fork and a session already continues `sessionRef`.
   */
  async importSession(session: ImportableSession, history: Array<HistoryItem>, sessionRef: string): Promise<Agent> {
    const workingDirectory = session.cwd ?? (await this.#defaultFolder());
    // Checked after the last await, so two imports at once cannot both pass.
    const existing = this.importedAs(session.provider, sessionRef);
    if (existing !== undefined) {
      throw new HttpError(`This session was already imported as "${existing.name}"; continue it there.`, 409, "already-imported");
    }
    const now = Date.now();
    const agent: Agent = {
      id: randomUUID(),
      name: session.title,
      role: "lead",
      provider: session.provider,
      model: undefined,
      effort: undefined,
      parentId: undefined,
      status: "idle",
      sessionRef,
      workingDirectory,
      mcp: undefined,
      createdAt: now,
      lastActivityAt: now,
      statusNote: undefined,
      links: [],
      worktree: undefined,
      compareGroup: undefined,
      archivedAt: undefined,
      allowGit: false,
      stoppedByRestart: false,
      suggestion: undefined,
      origin: undefined,
      teamId: undefined,
    };
    this.#store.agents.insert(agent, randomBytes(24).toString("hex"));
    const note: HistoryItem = { kind: "event", event: { type: "imported", from: session.provider, forked: AGENT_CAPABILITIES[session.provider].forksImports } };
    // History sits just before now, so it reads first and new messages follow it.
    this.#store.insertHistory(agent.id, [...history, note], now - history.length - 2);
    this.#emit({ type: "agent", agent });
    return agent;
  }

  /**
   * ### sendMessage
   *
   * Queues a message and starts a turn when the agent and a run slot are free.
   *
   * @param senderId - Sending agent, or `undefined` for the human or mothership.
   * @param kind - See {@link MessageKind}.
   * @returns The queued message.
   * @throws Error When the agent does not exist.
   * @throws {@link RuntimeLimitError} When the agent's worktree was merged or
   *   discarded, or its working folder no longer exists.
   */
  sendMessage(agentId: string, text: string, senderId: string | undefined, kind: MessageKind = "message"): AgentMessage {
    return this.#scheduler.enqueue(agentId, text, senderId, kind);
  }

  /**
   * ### cancelMessage
   *
   * Takes back a queued message before its turn starts; see {@link TurnScheduler.cancel}.
   *
   * @returns Whether it was removed.
   */
  cancelMessage(agentId: string, messageId: string): boolean {
    return this.#scheduler.cancel(agentId, messageId);
  }

  /**
   * ### stop
   *
   * Aborts the agent's current turn. Its queued messages wait until the next
   * message arrives.
   *
   * @returns Whether a turn was running.
   */
  stop(agentId: string): boolean {
    return this.#scheduler.stop(agentId);
  }

  /**
   * ### stopAll
   *
   * Stops several sessions' turns as one halt; see {@link TurnScheduler.stopAll}.
   *
   * @returns How many turns were running.
   */
  stopAll(agentIds: ReadonlyArray<string>): number {
    return this.#scheduler.stopAll(agentIds);
  }

  /**
   * ### turnUsage
   *
   * @returns What each finished turn of `agentIds` used, oldest first; turns with no known usage are left out.
   */
  turnUsage(agentIds: ReadonlyArray<string>): Array<TurnUsageRecord> {
    return this.#store.events.turnUsage(agentIds);
  }

  /**
   * ### clearSuggestions
   *
   * Prompt suggestions were turned off in Settings; see {@link TurnScheduler.clearSuggestions}.
   */
  clearSuggestions(): void {
    this.#scheduler.clearSuggestions();
  }

  /**
   * ### shutdown
   *
   * mothership is stopping: records running turns as stopped by the restart
   * and stops them. See {@link TurnScheduler.shutdown}.
   *
   * @returns The agents whose turns were running.
   */
  shutdown(): Array<string> {
    return this.#scheduler.shutdown();
  }

  /**
   * ### runningTurns
   *
   * @returns The sessions working right now, each sub-agent with the name of its lead.
   */
  runningTurns(): Array<RunningTurn> {
    return this.#scheduler.runningAgents().flatMap((id) => {
      const agent = this.#store.agents.get(id);
      if (agent === undefined) return [];
      let lead: Agent | undefined;
      for (let a = agent; a.parentId !== undefined; ) {
        const parent = this.#store.agents.get(a.parentId);
        if (parent === undefined) break;
        lead = a = parent;
      }
      return [{ id, name: agent.name, lead: lead?.name }];
    });
  }

  /**
   * ### continueAfterRestart
   *
   * Picks up a session a restart stopped, and the sub-agents under it that
   * the restart stopped too: each continues its provider conversation (Claude
   * resume, Codex `resumeThread`) with a note that it was interrupted, or gets
   * its message again if its conversation never started. A sub-agent's result
   * is still reported to the agent that gave it the work. Each leaves the
   * restart notice at once, even while it waits for a run slot, so continuing
   * twice queues nothing twice; see {@link continuationPlan}.
   *
   * @returns The sessions continued; empty when nothing in its team was stopped by a restart.
   */
  continueAfterRestart(agentId: string): Array<string> {
    const plan = continuationPlan(agentId, this.#store.agents.list(), new Set(this.#store.messages.agentsWithQueued()));
    for (const { id, action } of plan) {
      const agent = this.#store.agents.get(id);
      if (agent === undefined || !this.#scheduler.canTakeWork(id)) continue;
      this.#emit({ type: "agent", agent: this.#store.agents.update(id, { status: "idle" }) });
      if (action === "start") {
        this.#scheduler.pump(id);
        continue;
      }
      const next = continueMessage(agent, this.#store.messages.lastDelivered(id));
      this.sendMessage(id, next.text, next.senderId, next.kind);
    }
    return plan.map(({ id }) => id);
  }

  // ── Operations agents call through their mothership MCP server ──────────

  /**
   * ### agentIdForToken
   *
   * @returns The agent a control token belongs to, or `undefined`.
   */
  agentIdForToken(token: string): string | undefined {
    return this.#store.tokens.agentFor(token);
  }

  /**
   * ### summaries
   *
   * @returns Every agent as other agents see it.
   */
  summaries(): Array<AgentSummary> {
    const queued = this.#store.messages.queuedCounts(undefined);
    return this.#store.agents.list().map((agent) => this.#summary(agent, queued.get(agent.id) ?? 0));
  }

  /**
   * ### summary
   *
   * @returns One agent as other agents see it, or `undefined` if it does not exist.
   */
  summary(agentId: string): AgentSummary | undefined {
    const agent = this.#store.agents.get(agentId);
    if (agent === undefined) return undefined;
    return this.#summary(agent, this.#store.messages.queuedCounts(agentId).get(agentId) ?? 0);
  }

  #summary(agent: Agent, queuedMessages: number): AgentSummary {
    const lastOutput = this.#store.events.lastDoneOutput(agent.id);
    return {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      provider: agent.provider,
      model: agent.model,
      status: agent.status,
      parentId: agent.parentId,
      statusNote: agent.statusNote,
      links: agent.links,
      lastOutput: lastOutput === undefined ? undefined : truncateReport(lastOutput),
      queuedMessages,
    };
  }

  /**
   * ### spawn
   *
   * Creates a sub-agent of `parentId` and sends it `task`; the result is
   * reported back to the parent when the sub-agent's turn ends.
   *
   * Sub-agents work in the parent's folder (inside its worktree when it has
   * one) and can use only MCP servers the parent can.
   *
   * @returns The new agent.
   * @throws {@link RuntimeLimitError} Beyond the depth or child-count limit.
   */
  async spawn(
    parentId: string,
    input: Omit<NewAgent, "parentId" | "initialMessage" | "repo" | "compareGroup" | "teamId" | "briefing">,
    task: string,
  ): Promise<Agent> {
    if (this.#store.agents.get(parentId)?.origin === "secretary") {
      throw new RuntimeLimitError("The secretary does not create agents of its own. Give the work to a team with assign_to_team.", "secretary-no-sub-agents");
    }
    let depth = 0;
    for (let a = this.#store.agents.get(parentId); a?.parentId !== undefined; a = this.#store.agents.get(a.parentId)) depth++;
    if (depth + 1 > MAX_DEPTH) {
      throw new RuntimeLimitError(`Sub-agents can only be nested ${MAX_DEPTH} levels deep. Handle this yourself or hand it to your parent agent.`, "sub-agent-too-deep");
    }
    // Spawns still being created count too: an agent may ask for several at once.
    const pending = this.#spawning.get(parentId) ?? 0;
    if (this.#store.agents.countChildren(parentId) + pending >= MAX_CHILDREN_PER_AGENT) {
      throw new RuntimeLimitError(`An agent can create at most ${MAX_CHILDREN_PER_AGENT} sub-agents. Use message_agent to hand this to an existing agent.`, "too-many-sub-agents");
    }
    const parent = this.#store.agents.get(parentId);
    if (parent === undefined) throw new Error(`Unknown agent ${parentId}`);
    // A sub-agent never gets more than its parent: tools are limited to the
    // parent's servers, and it works in the parent's folder, so a parent in a
    // worktree keeps its sub-agents' edits inside that worktree (and its diff).
    const mcp = parent.mcp === undefined ? input.mcp : (input.mcp ?? parent.mcp).filter((name) => parent.mcp?.includes(name));
    this.#spawning.set(parentId, pending + 1);
    try {
      return await this.createAgent(
        { ...input, mcp, parentId, initialMessage: task, repo: parent.workingDirectory, compareGroup: undefined },
        parentId,
      );
    } finally {
      const left = (this.#spawning.get(parentId) ?? 1) - 1;
      if (left <= 0) this.#spawning.delete(parentId);
      else this.#spawning.set(parentId, left);
    }
  }

  /**
   * ### messageFromAgent
   *
   * @returns The queued message.
   * @throws {@link RuntimeLimitError} When the pair exceeds the message rate limit.
   * @throws Error When the recipient does not exist.
   */
  messageFromAgent(senderId: string, recipientId: string, text: string): AgentMessage {
    if (senderId === recipientId) throw new RuntimeLimitError("You cannot send a message to yourself.", "message-to-self");
    const key = `${senderId}→${recipientId}`;
    const now = Date.now();
    // Pairs whose window has passed (deleted agents' among them) would otherwise stay forever.
    for (const [pair, times] of this.#messageLog) {
      if (times.every((t) => now - t >= MESSAGE_LIMIT.windowMs)) this.#messageLog.delete(pair);
    }
    const recent = (this.#messageLog.get(key) ?? []).filter((t) => now - t < MESSAGE_LIMIT.windowMs);
    if (recent.length >= MESSAGE_LIMIT.count) {
      throw new RuntimeLimitError("You have sent too many messages to this agent. Wait a while, or check with the human via ask_human.", "message-rate-limited");
    }
    this.#messageLog.set(key, [...recent, now]);
    return this.sendMessage(recipientId, text, senderId);
  }

  /**
   * ### askHuman
   *
   * Puts an agent's question in your inbox. See {@link QuestionDesk.ask}.
   */
  askHuman(agentId: string, question: string, options: Array<string>): AgentQuestion {
    return this.#questions.ask(agentId, question, options);
  }

  /**
   * ### setAllowGit
   *
   * Turns git access on or off for a session (see `Agent.allowGit`). Applies
   * from its next turn.
   *
   * @throws {@link RuntimeLimitError} For a provider other than Claude.
   */
  setAllowGit(agentId: string, allowed: boolean): Agent {
    const agent = this.#store.agents.get(agentId);
    if (agent === undefined) throw new Error(`Unknown agent ${agentId}`);
    if (allowed && !AGENT_CAPABILITIES[agent.provider].gitAccess) throw new RuntimeLimitError(`Git access is available for ${namesOf(kindsWith("gitAccess"))} sessions only.`, "git-access-unsupported");
    const updated = this.#store.agents.setAllowGit(agentId, allowed);
    this.#emit({ type: "agent", agent: updated });
    return updated;
  }

  /**
   * ### updateProfile
   *
   * @returns The updated agent.
   */
  updateProfile(agentId: string, patch: { statusNote?: string; addLink?: AgentLink }): Agent {
    const current = this.#store.agents.get(agentId);
    if (current === undefined) throw new Error(`Unknown agent ${agentId}`);
    const { addLink, statusNote } = patch;
    const agent = this.#store.agents.updateProfile(agentId, {
      // Only keys being changed: an explicit `undefined` would erase the stored value.
      ...(statusNote === undefined ? {} : { statusNote }),
      ...(addLink === undefined ? {} : { links: [...current.links.filter((l) => l.url !== addLink.url), addLink].slice(-6) }),
    });
    this.#emit({ type: "agent", agent });
    return agent;
  }

  // ── Operations the human performs ──────────────────────────────────────

  /**
   * ### diff
   *
   * The agent's changes since its base commit. See {@link WorktreeOperations.diff}.
   */
  diff(agentId: string): Promise<string> {
    return this.#worktrees.diff(agentId);
  }

  /**
   * ### merge
   *
   * Merges the agent's work into its base branch. See {@link WorktreeOperations.merge}.
   */
  merge(agentId: string, message: string): Promise<string> {
    return this.#worktrees.merge(agentId, message);
  }

  /**
   * ### discard
   *
   * Throws away the agent's worktree and branch. See {@link WorktreeOperations.discard}.
   */
  discard(agentId: string): Promise<void> {
    return this.#worktrees.discard(agentId);
  }

  /**
   * ### deleteAgent
   *
   * Permanently deletes the session. See {@link WorktreeOperations.deleteAgent}.
   */
  deleteAgent(agentId: string): Promise<void> {
    this.#keepSecretary(agentId);
    return this.#worktrees.deleteAgent(agentId);
  }

  /** @throws {@link RuntimeLimitError} (`secretary-kept`) When `agentId` is the secretary, which is never archived or deleted. */
  #keepSecretary(agentId: string): void {
    if (this.#store.agents.get(agentId)?.origin === "secretary") {
      throw new RuntimeLimitError("The secretary is always kept. Use New conversation to start it afresh.", "secretary-kept");
    }
  }

  /**
   * ### secretary
   *
   * @returns The secretary session (`Agent.origin`), or `undefined` before it is first made.
   */
  secretary(): Agent | undefined {
    return this.#store.agents.withOrigin("secretary");
  }

  /**
   * ### startAfresh
   *
   * Starts the session's conversation afresh: the provider conversation is
   * forgotten, so the next turn begins from the briefing with `settings`. The
   * history stays, ended by a `fresh_start` note. Used for the secretary,
   * whose conversation would otherwise grow without end.
   *
   * @param settings - The backend, model, effort, and MCP servers from now on, and the briefing the next first turn gets.
   * @returns The updated agent.
   * @throws {@link RuntimeLimitError} (`session-running`) While its turn is running, which would write the old conversation back.
   * @throws Error When the agent does not exist.
   */
  startAfresh(agentId: string, settings: Pick<Agent, "provider" | "model" | "effort" | "mcp"> & { briefing: string | undefined }): Agent {
    const current = this.#store.agents.get(agentId);
    if (current === undefined) throw new Error(`Unknown agent ${agentId}`);
    if (this.#scheduler.isRunning(agentId)) throw new RuntimeLimitError("Stop the running turn before starting a new conversation.", "session-running");
    const agent = this.#store.agents.startAfresh(agentId, settings);
    // Nothing to mark off while it has not said anything yet.
    if (current.sessionRef !== undefined) this.#emit({ type: "event", record: this.#store.events.insert(agentId, { type: "fresh_start" }) });
    this.#emit({ type: "agent", agent });
    return agent;
  }

  /**
   * ### setArchived
   *
   * Hides the session from the list (or brings it back). Archiving stops a
   * running turn; the history and any worktree are kept.
   *
   * @returns The updated agent.
   * @throws Error When the agent does not exist.
   */
  setArchived(agentId: string, archived: boolean): Agent {
    if (archived) this.#keepSecretary(agentId);
    if (archived) this.#scheduler.stop(agentId);
    const agent = this.#store.agents.setArchived(agentId, archived);
    this.#emit({ type: "agent", agent });
    return agent;
  }

  /**
   * ### repoFor
   *
   * @returns The git repository root for `dir`, or `undefined` when it is not in one.
   */
  async repoFor(dir: string | undefined): Promise<string | undefined> {
    return repoRoot(dir ?? (await this.#defaultFolder()));
  }

  /**
   * ### resolveQuestion
   *
   * Answers or dismisses an open question. See {@link QuestionDesk.resolve}.
   */
  resolveQuestion(questionId: string, answer: string | undefined): AgentQuestion | undefined {
    return this.#questions.resolve(questionId, answer);
  }

  #emit(update: LiveUpdate): void {
    // One broken subscriber (a closed stream) must not fail the turn or operation that emitted.
    for (const listener of this.#listeners) {
      try {
        listener(update);
      } catch (error) {
        console.error("[mothership] live update listener failed", error);
      }
    }
  }
}
