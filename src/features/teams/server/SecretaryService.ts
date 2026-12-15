import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Agent } from "@/features/sessions/model/Agent";
import type { LeadChoice } from "@/features/sessions/model/Lead";
import { SECRETARY_NAME, SECRETARY_NOTES_FILE, secretaryBriefing } from "@/features/teams/model/Secretary";

/**
 * ### SecretarySettings
 *
 * Your choices for the secretary (Settings → Agents → Secretary).
 */
export type SecretarySettings = {
  /** The backend, model, and effort that run it. */
  lead: LeadChoice;
  /** It asks you before handing work to a team. */
  askFirst: boolean;
};

/**
 * ### SecretarySession
 *
 * What the secretary's session is made from, or started afresh with.
 */
export type SecretarySession = { lead: LeadChoice; briefing: string };

/**
 * ### SecretaryServiceDependencies
 *
 * What the composition root builds {@link SecretaryService} from: the agent
 * runtime's operations, which this feature never reaches for itself.
 */
export type SecretaryServiceDependencies = {
  /** The secretary's own folder (`.mothership/secretary`); made on first use. */
  folder: string;
  settings: () => Promise<SecretarySettings>;
  /** The secretary session, if it was made already. */
  find: () => Agent | undefined;
  /** Creates the secretary session in `folder`, with no first message. */
  create: (session: SecretarySession & { name: string; folder: string }) => Promise<Agent>;
  /** Starts the session's conversation afresh with `session` (the runtime's `startAfresh`). */
  startAfresh: (agentId: string, session: SecretarySession) => Agent;
};

/**
 * ### SecretaryService
 *
 * The secretary: the one session you talk to, which hands your requests to
 * teams. There is one, made the first time it is asked for and kept from
 * then on; its conversation can be started afresh, which is also when a
 * change of its settings takes effect.
 */
export class SecretaryService {
  readonly #deps: SecretaryServiceDependencies;
  /** The creation in progress, so two requests at once make one secretary. */
  #creating: Promise<Agent> | undefined;

  constructor(deps: SecretaryServiceDependencies) {
    this.#deps = deps;
  }

  /**
   * ### get
   *
   * @returns The secretary session, or `undefined` before it is first made.
   */
  get(): Agent | undefined {
    return this.#deps.find();
  }

  /**
   * ### ensure
   *
   * @returns The secretary session, made now (with its folder and an empty notes file) when there is none yet.
   */
  ensure(): Promise<Agent> {
    const existing = this.#deps.find();
    if (existing !== undefined) return Promise.resolve(existing);
    this.#creating ??= this.#create().finally(() => {
      this.#creating = undefined;
    });
    return this.#creating;
  }

  /**
   * ### newConversation
   *
   * Starts the secretary's conversation afresh with your current settings:
   * it forgets the conversation so far (which stays on screen as history) and
   * carries on from its notes file.
   *
   * @returns The secretary session.
   * @throws `RuntimeLimitError` (`session-running`) While its turn is running.
   */
  async newConversation(): Promise<Agent> {
    const secretary = await this.ensure();
    return this.#deps.startAfresh(secretary.id, await this.#session());
  }

  async #session(): Promise<SecretarySession> {
    const { lead, askFirst } = await this.#deps.settings();
    return { lead, briefing: secretaryBriefing({ askFirst }) };
  }

  async #create(): Promise<Agent> {
    const { folder } = this.#deps;
    await mkdir(/*turbopackIgnore: true*/ folder, { recursive: true });
    // `wx`: notes from an earlier secretary (its session was lost with the database, say) are kept.
    await writeFile(/*turbopackIgnore: true*/ path.join(folder, SECRETARY_NOTES_FILE), "# Notes\n", { flag: "wx" }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    });
    return this.#deps.create({ ...(await this.#session()), name: SECRETARY_NAME, folder });
  }
}
