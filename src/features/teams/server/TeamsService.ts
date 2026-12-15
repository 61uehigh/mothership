import { randomUUID } from "node:crypto";
import type { Agent } from "@/features/sessions/model/Agent";
import type { LeadChoice } from "@/features/sessions/model/Lead";
import { noteRefusal } from "@/features/teams/model/Secretary";
import { assignRefusal, editedNotes, teamBriefing, type NewTeam, type Team, type TeamChange, type TeamWork } from "@/features/teams/model/Team";
import type { TeamStore } from "@/features/teams/server/TeamStore";
import { HttpError } from "@/platform/http/HttpError";

/**
 * ### TeamLeadSession
 *
 * The lead session a piece of a team's work starts as: the team's settings
 * (or what you changed for this piece of work), the task as its first
 * message, and the team's briefing.
 */
export type TeamLeadSession = {
  name: string;
  lead: LeadChoice;
  /** The folder to work in (a worktree of it when `worktree`); `undefined` for your default folder. */
  folder: string | undefined;
  mcp: Array<string> | undefined;
  worktree: boolean;
  allowGit: boolean;
  /** The first message. */
  task: string;
  teamId: string;
  /** Goes into the session's first-turn briefing; see `teamBriefing`. */
  briefing: string;
};

/**
 * ### TeamsServiceDependencies
 *
 * What the composition root builds {@link TeamsService} from.
 */
export type TeamsServiceDependencies = {
  store: TeamStore;
  /**
   * Creates the session and starts its first turn (the agent runtime's
   * session creation, which this feature never reaches for itself).
   *
   * @param sender - The agent the work came from, which gets the result reported back; `undefined` for you.
   */
  startSession: (session: TeamLeadSession, sender: string | undefined) => Promise<Agent>;
};

/**
 * ### TeamsService
 *
 * Teams and the work given to them. A team is settings plus notes; giving it
 * work starts a new lead session from those settings ({@link TeamsService.assign}),
 * so several pieces of a team's work run side by side and each is reviewed on
 * its own.
 */
export class TeamsService {
  readonly #store: TeamStore;
  readonly #startSession: TeamsServiceDependencies["startSession"];

  constructor({ store, startSession }: TeamsServiceDependencies) {
    this.#store = store;
    this.#startSession = startSession;
  }

  /**
   * ### list
   *
   * @returns Every team, archived ones included, oldest first.
   * @throws HttpError 409 when `teams.json` cannot be read or is not a list.
   */
  list(): Promise<Array<Team>> {
    return this.#store.list();
  }

  /**
   * ### create
   *
   * @param input - `folder` is taken as it is: the route has checked that it exists.
   * @returns The new team.
   */
  create(input: NewTeam): Promise<Team> {
    return this.#store.add({
      id: randomUUID(),
      name: input.name,
      charter: input.charter,
      folder: input.folder,
      lead: input.lead,
      mcp: input.mcp ?? undefined,
      worktree: input.worktree,
      allowGit: input.allowGit,
      notes: [],
      paused: false,
      createdAt: Date.now(),
      archivedAt: undefined,
    });
  }

  /**
   * ### update
   *
   * Changes the fields `change` names (see `teamChangeSchema`). Work already
   * given to the team keeps the settings it started with.
   *
   * @returns The changed team.
   * @throws HttpError 404 `team-not-found`.
   */
  update(id: string, change: TeamChange): Promise<Team> {
    const { notes, archived, mcp, folder, ...fields } = change;
    const now = Date.now();
    return this.#store.update(id, (team) => ({
      ...team,
      // Only keys being changed: `partial()` leaves the others out, and an explicit `undefined` must not erase a value.
      ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
      folder: folder === undefined ? team.folder : (folder ?? undefined),
      mcp: mcp === undefined ? team.mcp : (mcp ?? undefined),
      notes: notes === undefined ? team.notes : editedNotes(team.notes, notes, now, randomUUID),
      archivedAt: archived === undefined ? team.archivedAt : archived ? (team.archivedAt ?? now) : undefined,
    }));
  }

  /**
   * ### get
   *
   * @returns The team, or `undefined` when there is none with this id.
   */
  get(id: string): Promise<Team | undefined> {
    return this.#store.get(id);
  }

  /**
   * ### addNote
   *
   * Adds one line to the team's notes, for the lead of a piece of its work
   * (`add_team_note`). You edit and delete notes in Settings.
   *
   * @returns The changed team.
   * @throws HttpError 404 `team-not-found`; 409 with the reason from `noteRefusal`
   *   (too long, a duplicate, or the list is full), worded for the agent.
   */
  addNote(teamId: string, text: string): Promise<Team> {
    const note = text.trim();
    return this.#store.update(teamId, (team) => {
      const refusal = noteRefusal(team.notes, note);
      if (refusal !== undefined) throw new HttpError(refusal, 409);
      return { ...team, notes: [...team.notes, { id: randomUUID(), text: note, createdAt: Date.now() }] };
    });
  }

  /**
   * ### assign
   *
   * Gives the team one piece of work: a new top-level lead session made from
   * the team's settings, briefed with its charter and notes, whose first
   * message is the task. It works in the folder the work names, else the
   * team's, else your default folder.
   *
   * @param sender - The agent handing the work over, which gets the lead's result reported back; `undefined` when you do.
   * @returns The lead session.
   * @throws HttpError 404 `team-not-found`; 409 `team-archived` or `team-paused`,
   *   which take no new work. Whatever starting the session throws (a missing
   *   folder, a folder that is not a git repository for a worktree) passes through.
   */
  async assign(teamId: string, work: TeamWork, sender: string | undefined = undefined): Promise<Agent> {
    const team = await this.#store.get(teamId);
    if (team === undefined) throw new HttpError("No such team", 404, "team-not-found");
    const refusal = assignRefusal(team);
    if (refusal !== undefined) throw new HttpError(`The team "${team.name}" is ${refusal === "team-paused" ? "paused" : "archived"} and takes no new work`, 409, refusal);
    return this.#startSession(
      {
        name: work.name,
        lead: work.lead ?? team.lead,
        folder: work.folder ?? team.folder,
        mcp: team.mcp,
        worktree: work.worktree ?? team.worktree,
        allowGit: work.allowGit ?? team.allowGit,
        task: work.task,
        teamId: team.id,
        briefing: teamBriefing(team),
      },
      sender,
    );
  }
}
