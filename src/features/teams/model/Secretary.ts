import type { Agent } from "@/features/sessions/model/Agent";
import type { LeadChoice } from "@/features/sessions/model/Lead";
import { TEAM_NOTE_MAX, TEAM_NOTES_MAX, type Team, type TeamNote } from "@/features/teams/model/Team";
import { isAssignment, teamSummary } from "@/features/teams/model/teamWork";

/**
 * ### SECRETARY_NAME
 *
 * The secretary session's name, as agents see it. Your screen shows its own word for it.
 */
export const SECRETARY_NAME = "Secretary";

/**
 * ### DEFAULT_SECRETARY_LEAD
 *
 * What runs the secretary until you choose in Settings → Agents: routing
 * work and summarising results needs less than leading a team does.
 */
export const DEFAULT_SECRETARY_LEAD: LeadChoice = { provider: "claude", model: "sonnet", effort: "medium" };

/**
 * ### SECRETARY_NOTES_FILE
 *
 * The file in the secretary's folder that carries what it should remember
 * from one conversation to the next.
 */
export const SECRETARY_NOTES_FILE = "notes.md";

/**
 * ### secretaryBriefing
 *
 * What the teams feature adds to the secretary's first-turn briefing
 * (`NewAgent.briefing`): how to work through teams, its notes file, and
 * which language to use with whom. English, since an agent reads it.
 *
 * @param askFirst - You chose to be asked before work is handed to a team (Settings → Agents).
 * @returns Markdown with its own heading.
 */
export function secretaryBriefing({ askFirst }: { askFirst: boolean }): string {
  return [
    "## Working through teams",
    "The human runs their work like a company: standing teams, each with a charter and its own notes. A team is for a project or for a function (code review, frontend, infrastructure). You are the only one the human talks to, and the only one who gives teams work.",
    "",
    "- **list_teams**: The teams, what each is responsible for, whether it has a folder of its own, and how much it has in progress. Call it before assigning; teams change.",
    "- **assign_to_team**: Give a team one piece of work. This starts a new lead session for that team, which plans the work and creates its own workers. Write the task so it stands on its own: goal, context, constraints, and what to report back. When its turn ends, the result is reported to you as a new message, so end your turn instead of waiting.",
    "",
    "How to work:",
    "- Do small things yourself with your own tools (looking something up, summarising, a quick answer). Give a team what needs code, files, or sustained work.",
    "- One piece of work is one assignment. Follow-ups to work already given go to that lead with message_agent, not to a new assignment.",
    "- A team without a folder of its own works wherever its work is: pass `folder` (a full path) to assign_to_team. Ask the human when you do not know the folder, and write the folders you learn in your notes.",
    "- If no team fits, say so and suggest which team to create (Settings → Workspace → Teams). You cannot create or change teams.",
    askFirst
      ? "- Before every assign_to_team, tell the human which team gets what and get their go-ahead with ask_human. They asked for this."
      : "- Assign without asking first when the human's request is clear; they see every assignment and can stop it.",
    "- When a report arrives, tell the human what came of it: the conclusion first, then what needs their attention (changes to review and merge, questions, failures). Several reports may arrive one after another; do not repeat what you already said.",
    "- Leads ask the human directly when they need a decision or an approval; those questions are shown to the human beside this conversation. You cannot answer for the human.",
    "",
    "Language:",
    "- Answer the human in the language they write to you in.",
    "- Write to teams in English unless the work itself is in another language. Reports come back in English; put them in the human's language yourself.",
    "",
    `Your memory: this conversation is started afresh from time to time, and then you remember none of it. What should outlive it goes in \`${SECRETARY_NOTES_FILE}\` in your working folder: the human's preferences, which folder belongs to which project, work in progress and who has it. Read it at the start of a conversation and keep it short and current.`,
  ].join("\n");
}

/**
 * ### TeamTool
 *
 * The mothership control tools that concern teams.
 */
export type TeamTool = "list_teams" | "assign_to_team" | "add_team_note";

/**
 * ### teamToolRefusal
 *
 * Who may call which team tool: the secretary lists teams and assigns work,
 * a team's lead lists teams and adds to its own team's notes, and nobody
 * else (a sub-agent, a session outside any team) calls any of them. Work
 * between teams goes through the secretary, so a lead cannot assign.
 *
 * @returns What to tell the calling agent, or `undefined` when it may call `tool`.
 */
export function teamToolRefusal(tool: TeamTool, caller: Pick<Agent, "origin" | "parentId" | "teamId">): string | undefined {
  const secretary = caller.origin === "secretary";
  const lead = isAssignment(caller);
  switch (tool) {
    case "list_teams":
      return secretary || lead ? undefined : "Only the secretary and team leads can list teams.";
    case "assign_to_team":
      if (secretary) return undefined;
      return lead
        ? "Only the secretary gives teams work. If another team should do something, say so in your report."
        : "Only the secretary gives teams work.";
    case "add_team_note":
      if (lead) return undefined;
      return secretary ? "Team notes are written by the team's own lead. Keep your own notes in your working folder." : "Only a team's lead can add to its notes. Put what you learned in your report.";
  }
}

/**
 * ### noteRefusal
 *
 * Why a lead's note cannot be added to a team's notes: every note is in
 * every later lead's briefing, so a note is one line and the list is short.
 *
 * @param text - The note, trimmed.
 * @returns What to tell the lead, or `undefined` when the note can be added.
 */
export function noteRefusal(notes: ReadonlyArray<TeamNote>, text: string): string | undefined {
  if (text === "") return "A note cannot be empty.";
  if (text.length > TEAM_NOTE_MAX) return `A team note is one line of at most ${TEAM_NOTE_MAX} characters; this one has ${text.length}. Shorten it to what the next lead must know.`;
  if (notes.some((note) => note.text === text)) return "The team already has this note.";
  if (notes.length >= TEAM_NOTES_MAX) return `The team already has ${TEAM_NOTES_MAX} notes, the most it keeps. Put this in your report; the human prunes the notes.`;
  return undefined;
}

/**
 * ### TeamListing
 *
 * One team as `list_teams` shows it to an agent.
 */
export type TeamListing = {
  id: string;
  name: string;
  /** What the team is responsible for. */
  charter: string;
  /** The team's own folder; `null` when each piece of work names its folder. */
  folder: string | null;
  /** Takes no new work while set. */
  paused: boolean;
  /** Pieces of work with a turn running. */
  working: number;
  /** Pieces of work waiting for the human's answer. */
  waitingForHuman: number;
  /** Pieces of work not archived yet, whatever their state. */
  open: number;
};

/**
 * ### teamListing
 *
 * @param waiting - Ids of the agents with an open question for you.
 * @returns The teams in use (archived ones left out), oldest first, each with how much it has in progress.
 */
export function teamListing(teams: ReadonlyArray<Team>, agents: ReadonlyArray<Agent>, waiting: ReadonlySet<string>): Array<TeamListing> {
  return [...teams]
    .filter((team) => team.archivedAt === undefined)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((team) => {
      const summary = teamSummary(team.id, agents, waiting);
      return {
        id: team.id,
        name: team.name,
        charter: team.charter,
        folder: team.folder ?? null,
        paused: team.paused,
        working: summary.working,
        waitingForHuman: summary.needsYou,
        open: summary.total,
      };
    });
}
