import { describe, expect, it } from "vitest";
import { noteRefusal, teamToolRefusal, type TeamTool } from "@/features/teams/model/Secretary";
import { TEAM_NOTE_MAX, TEAM_NOTES_MAX, type TeamNote } from "@/features/teams/model/Team";

const secretary = { origin: "secretary", parentId: undefined, teamId: undefined } as const;
const lead = { origin: undefined, parentId: undefined, teamId: "t1" };
const worker = { origin: undefined, parentId: "lead", teamId: undefined };
const loneSession = { origin: undefined, parentId: undefined, teamId: undefined };

const allowed = (tool: TeamTool, caller: Parameters<typeof teamToolRefusal>[1]) => teamToolRefusal(tool, caller) === undefined;

describe("teamToolRefusal", () => {
  it("lets only the secretary give teams work, so work between teams goes through it", () => {
    expect(allowed("assign_to_team", secretary)).toBe(true);
    expect(allowed("assign_to_team", lead)).toBe(false);
    expect(allowed("assign_to_team", worker)).toBe(false);
    expect(allowed("assign_to_team", loneSession)).toBe(false);
  });

  it("lets only a team's lead add to the team's notes", () => {
    expect(allowed("add_team_note", lead)).toBe(true);
    expect(allowed("add_team_note", secretary)).toBe(false);
    // A sub-agent has no team id of its own, and a session outside any team has no team to write to.
    expect(allowed("add_team_note", worker)).toBe(false);
    expect(allowed("add_team_note", loneSession)).toBe(false);
  });

  it("shows the teams to the secretary and to leads, not to workers or sessions outside a team", () => {
    expect(allowed("list_teams", secretary)).toBe(true);
    expect(allowed("list_teams", lead)).toBe(true);
    expect(allowed("list_teams", worker)).toBe(false);
    expect(allowed("list_teams", loneSession)).toBe(false);
  });
});

describe("noteRefusal", () => {
  const notes = (count: number): Array<TeamNote> => Array.from({ length: count }, (_, i) => ({ id: `n${i}`, text: `note ${i}`, createdAt: i }));

  it("takes a note up to the length cap and refuses one character more", () => {
    expect(noteRefusal([], "x".repeat(TEAM_NOTE_MAX))).toBeUndefined();
    expect(noteRefusal([], "x".repeat(TEAM_NOTE_MAX + 1))).toContain(String(TEAM_NOTE_MAX + 1));
  });

  it("refuses a note once the team has as many as it keeps", () => {
    expect(noteRefusal(notes(TEAM_NOTES_MAX - 1), "new")).toBeUndefined();
    expect(noteRefusal(notes(TEAM_NOTES_MAX), "new")).toBeDefined();
  });

  it("refuses an empty note and one the team already has", () => {
    expect(noteRefusal([], "")).toBeDefined();
    expect(noteRefusal(notes(2), "note 1")).toBeDefined();
  });
});
