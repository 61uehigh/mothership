import { z } from "zod";
import { SESSION_NAME_MAX } from "@/features/sessions/model/Agent";
import { leadChoiceSchema, type LeadChoice } from "@/features/sessions/model/Lead";

/**
 * ### TEAM_NAME_MAX
 *
 * The longest team name, in characters.
 */
export const TEAM_NAME_MAX = 60;

/**
 * ### TEAM_CHARTER_MAX
 *
 * The longest charter, in characters. It goes into every lead's first
 * briefing, so it is a paragraph, not a document.
 */
export const TEAM_CHARTER_MAX = 2000;

/**
 * ### TEAM_NOTE_MAX
 *
 * The longest single team note, in characters: one line of knowledge.
 */
export const TEAM_NOTE_MAX = 500;

/**
 * ### TEAM_NOTES_MAX
 *
 * How many notes a team keeps. Every note is in every lead's first briefing,
 * so the list is kept short enough to read.
 */
export const TEAM_NOTES_MAX = 50;

/**
 * ### TeamNote
 *
 * One line of what a team has learned, kept across its pieces of work.
 */
export type TeamNote = {
  id: string;
  text: string;
  /** Epoch milliseconds it was written. */
  createdAt: number;
};

/**
 * ### Team
 *
 * A standing team: settings and notes, not an agent. Each piece of work given
 * to it becomes a new lead session made from these settings (see
 * `TeamsService.assign`); what carries over between them is `notes`.
 */
export type Team = {
  id: string;
  /** E.g. "mothership", "Research". */
  name: string;
  /** What the team is responsible for, in a paragraph; part of every lead's first briefing. */
  charter: string;
  /**
   * The folder its leads work in (an absolute path). `undefined` for a team
   * that works wherever its work is, e.g. a code review or design team: each
   * piece of work then names its folder, or starts in your default folder.
   */
  folder: string | undefined;
  /** The backend, model, and effort of its leads. */
  lead: LeadChoice;
  /** MCP servers its agents may use; `undefined` means all enabled servers. */
  mcp: Array<string> | undefined;
  /** Each piece of work gets its own git worktree of the folder it works in. */
  worktree: boolean;
  /** Its leads may run `git` (see `Agent.allowGit`). */
  allowGit: boolean;
  /** Knowledge that outlives a piece of work, oldest first. */
  notes: Array<TeamNote>;
  /** Takes no new work while set. */
  paused: boolean;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds you archived it; `undefined` while it is in use. */
  archivedAt: number | undefined;
};

const noteSchema = z.object({ id: z.string().min(1), text: z.string().min(1), createdAt: z.number() });

/**
 * ### teamSchema
 *
 * One team as saved in `.mothership/teams.json`. JSON has no `undefined`, so
 * absent keys are read back as the explicit `undefined`s of {@link Team}.
 */
export const teamSchema: z.ZodType<Team> = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    charter: z.string().default(""),
    folder: z.string().min(1).optional(),
    lead: leadChoiceSchema,
    mcp: z.array(z.string()).optional(),
    worktree: z.boolean().default(false),
    allowGit: z.boolean().default(false),
    notes: z.array(noteSchema).default([]),
    paused: z.boolean().default(false),
    createdAt: z.number(),
    archivedAt: z.number().optional(),
  })
  .transform((team) => ({
    ...team,
    lead: { provider: team.lead.provider, model: team.lead.model, effort: team.lead.effort },
    folder: team.folder,
    mcp: team.mcp,
    archivedAt: team.archivedAt,
  }));

const name = z.string().trim().min(1, "Give the team a name").max(TEAM_NAME_MAX);
const charter = z.string().trim().max(TEAM_CHARTER_MAX, `A charter can be at most ${TEAM_CHARTER_MAX} characters`);
const folder = z.string().trim().min(1);
const lead = leadChoiceSchema.transform((choice): LeadChoice => ({ provider: choice.provider, model: choice.model, effort: choice.effort }));

/**
 * ### newTeamSchema
 *
 * Body of `POST /api/teams`. `folder` left out makes a team with no folder
 * of its own; `mcp` left out (or `null`) means every enabled server.
 */
export const newTeamSchema = z.object({
  name,
  charter: charter.default(""),
  folder: folder.optional(),
  lead,
  mcp: z.array(z.string()).nullish(),
  worktree: z.boolean().default(false),
  allowGit: z.boolean().default(false),
});

/**
 * ### NewTeam
 *
 * See {@link newTeamSchema}.
 */
export type NewTeam = z.infer<typeof newTeamSchema>;

/**
 * ### teamChangeSchema
 *
 * Body of `PATCH /api/teams/[id]`: only the fields it names change.
 * `folder: null` takes the team's folder away and `mcp: null` goes back to
 * every enabled server. `notes` replaces the whole
 * list: an entry with the `id` of a note the team has keeps that note's age,
 * any other entry is a new note, and notes left out are deleted.
 * `archived` archives the team or brings it back.
 */
export const teamChangeSchema = z
  .object({
    name,
    charter,
    folder: folder.nullable(),
    lead,
    mcp: z.array(z.string()).nullable(),
    worktree: z.boolean(),
    allowGit: z.boolean(),
    notes: z.array(z.object({ id: z.string().min(1).optional(), text: z.string().trim().max(TEAM_NOTE_MAX, `A note can be at most ${TEAM_NOTE_MAX} characters`) })).max(TEAM_NOTES_MAX),
    paused: z.boolean(),
    archived: z.boolean(),
  })
  .partial();

/**
 * ### TeamChange
 *
 * See {@link teamChangeSchema}.
 */
export type TeamChange = z.infer<typeof teamChangeSchema>;

/**
 * ### teamWorkSchema
 *
 * Body of `POST /api/teams/[id]/assignments`: one piece of work for the team.
 * The rest are what you changed in the New session dialog after picking the
 * team; a field left out takes the team's setting. There is none for MCP
 * servers: a team's list is the most its agents may use.
 */
export const teamWorkSchema = z.object({
  /** The lead session's name. */
  name: z.string().trim().min(1).max(SESSION_NAME_MAX),
  /** The lead's first message. */
  task: z.string().trim().min(1, "Write what the team should do"),
  lead: lead.optional(),
  worktree: z.boolean().optional(),
  allowGit: z.boolean().optional(),
});

/**
 * ### TeamWork
 *
 * See {@link teamWorkSchema}; `folder` is added by the route once it has
 * checked that the folder exists.
 */
export type TeamWork = z.infer<typeof teamWorkSchema> & { folder?: string };

/**
 * ### TeamsView
 *
 * What `GET /api/teams` answers: every team, archived ones included, and the
 * names of the MCP servers a team can be limited to.
 */
export type TeamsView = { teams: Array<Team>; mcpServers: Array<string> };

/**
 * ### editedNotes
 *
 * The notes a team has after an edit in Settings (see {@link teamChangeSchema}):
 * in the order given, empty ones dropped, each keeping its `id` and age when
 * it names a note the team already has.
 *
 * @param now - Epoch milliseconds, for notes that are new.
 * @param newId - Makes the id of a new note.
 */
export function editedNotes(current: ReadonlyArray<TeamNote>, edits: ReadonlyArray<{ id?: string; text: string }>, now: number, newId: () => string): Array<TeamNote> {
  const byId = new Map(current.map((note) => [note.id, note]));
  const kept = new Set<string>();
  const notes: Array<TeamNote> = [];
  for (const edit of edits) {
    const text = edit.text.trim();
    if (text === "") continue;
    const existing = edit.id === undefined || kept.has(edit.id) ? undefined : byId.get(edit.id);
    if (existing !== undefined) kept.add(existing.id);
    notes.push(existing === undefined ? { id: newId(), text, createdAt: now } : { ...existing, text });
  }
  return notes;
}

/**
 * ### assignRefusal
 *
 * @returns Why `team` takes no new work, or `undefined` when it does. An archived team says so even when it is also paused.
 */
export function assignRefusal(team: Pick<Team, "paused" | "archivedAt">): "team-archived" | "team-paused" | undefined {
  if (team.archivedAt !== undefined) return "team-archived";
  return team.paused ? "team-paused" : undefined;
}

/**
 * ### teamBriefing
 *
 * What a team adds to its lead's first-turn briefing (`NewAgent.briefing`):
 * that it leads one piece of the team's work, the charter, the team's notes,
 * and how to add to them. English, since an agent reads it, not you.
 *
 * @returns Markdown with its own heading.
 */
export function teamBriefing(team: Pick<Team, "name" | "charter" | "notes">): string {
  const lines = [
    `## Your team: ${team.name}`,
    `You lead one piece of work for the standing team "${team.name}". Every piece of its work gets a new lead like you, so nothing from the team's earlier work is in your conversation; what carries over is the charter and the team notes below.`,
  ];
  if (team.charter.trim() !== "") lines.push("", "Charter (what this team is responsible for):", team.charter.trim());
  lines.push(
    "",
    team.notes.length === 0
      ? "Team notes: none yet."
      : "Team notes (what earlier work on this team learned; check one against the code before relying on it):",
    ...team.notes.map((note) => `- ${note.text}`),
    "",
    `When you learn something the team's next lead must know (a convention, a pitfall, where something lives), add it with the mothership tool **add_team_note**: one line of at most ${TEAM_NOTE_MAX} characters, a fact, not a log of what you did. **list_teams** shows the other teams; you cannot give them work, so if another team should do something, say so in your report.`,
  );
  return lines.join("\n");
}
