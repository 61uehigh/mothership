import { describe, expect, it } from "vitest";
import { editedNotes, type TeamNote } from "@/features/teams/model/Team";

const notes: Array<TeamNote> = [
  { id: "a", text: "Tests run with pnpm test", createdAt: 1 },
  { id: "b", text: "The API lives in src/app/api", createdAt: 2 },
];
const ids = () => {
  let n = 0;
  return () => `new-${++n}`;
};

describe("editedNotes", () => {
  it("keeps a note's id and age when its text is edited", () => {
    expect(editedNotes(notes, [{ id: "a", text: "Tests run with pnpm test --run" }], 9, ids())).toEqual([{ id: "a", text: "Tests run with pnpm test --run", createdAt: 1 }]);
  });

  it("dates a new note now, and drops empty ones and notes left out", () => {
    expect(editedNotes(notes, [{ text: "  " }, { id: "b", text: "" }, { text: " Deploys are manual " }], 9, ids())).toEqual([{ id: "new-1", text: "Deploys are manual", createdAt: 9 }]);
  });

  it("never gives two notes the same id: an unknown or repeated id makes a new note", () => {
    const edited = editedNotes(notes, [{ id: "a", text: "one" }, { id: "a", text: "two" }, { id: "zzz", text: "three" }], 9, ids());
    expect(edited.map((note) => note.id)).toEqual(["a", "new-1", "new-2"]);
  });
});
