"use client";

import { Pencil, X } from "lucide-react";
import { useState } from "react";
import { TEAM_NOTE_MAX, TEAM_NOTES_MAX, type Team } from "@/features/teams/model/Team";
import { afterTeamChange } from "@/shell/teams";
import { useT } from "@/ui/i18n/useT";
import { ICON_BUTTON } from "@/ui/iconButtons";
import { reportFailure } from "@/ui/notices";
import { fetchJson, jsonRequest } from "@/ui/useJson";

const INPUT = "w-full rounded-md border border-zinc-300 bg-transparent px-2.5 py-1 text-xs dark:border-zinc-700";

/**
 * ### TeamNotes
 *
 * A team's notes, edited where you read them: every lead of the team gets
 * these in its first briefing, and leads add to them as they work, so this
 * is where you correct or delete what they wrote and add what they should
 * know. Each change is saved at once.
 */
export function TeamNotes({ team }: { team: Team }) {
  const t = useT();
  const [editing, setEditing] = useState<{ id: string; text: string } | undefined>(undefined);
  const [added, setAdded] = useState("");
  const [busy, setBusy] = useState(false);
  const full = team.notes.length >= TEAM_NOTES_MAX;

  /** Saves the whole list; the server keeps the age of the notes whose id it knows. */
  async function save(notes: Array<{ id?: string; text: string }>): Promise<boolean> {
    setBusy(true);
    const result = await afterTeamChange(fetchJson<Team>(`/api/teams/${team.id}`, jsonRequest("PATCH", { notes })));
    setBusy(false);
    return reportFailure(t("teams.tab.notesFailed"), result);
  }

  const current = team.notes.map(({ id, text }) => ({ id, text }));

  return (
    <div className="flex flex-col gap-1.5">
      {team.notes.length === 0 && <p className="text-xs text-zinc-500">{t("teams.tab.noNotes")}</p>}
      <ul className="flex flex-col gap-1">
        {team.notes.map((note, index) =>
          editing?.id === note.id ? (
            <li key={note.id}>
              <form
                className="flex items-start gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  const text = editing.text.trim();
                  // An emptied note is a deleted one.
                  void save(current.flatMap((n) => (n.id !== note.id ? [n] : text === "" ? [] : [{ id: n.id, text }]))).then((ok) => ok && setEditing(undefined));
                }}
              >
                <input
                  autoFocus
                  aria-label={t("teams.tab.editNote", { number: index + 1 })}
                  className={INPUT}
                  maxLength={TEAM_NOTE_MAX}
                  value={editing.text}
                  onChange={(event) => setEditing({ id: note.id, text: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setEditing(undefined);
                  }}
                />
                <button type="submit" disabled={busy} className="shrink-0 rounded-md border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800">
                  {t("settings.save")}
                </button>
              </form>
            </li>
          ) : (
            <li key={note.id} className="group flex items-start gap-1.5 rounded-md px-2 py-1 text-[13px] hover:bg-zinc-100 dark:hover:bg-zinc-800/60">
              <span className="mt-[7px] size-1 shrink-0 rounded-full bg-zinc-400" />
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{note.text}</span>
              <button type="button" aria-label={t("teams.tab.editNote", { number: index + 1 })} title={t("teams.tab.editNoteTitle")} className={ICON_BUTTON} disabled={busy} onClick={() => setEditing({ id: note.id, text: note.text })}>
                <Pencil size={12} />
              </button>
              <button type="button" aria-label={t("teams.tab.removeNote", { number: index + 1 })} title={t("teams.tab.removeNoteTitle")} className={ICON_BUTTON} disabled={busy} onClick={() => void save(current.filter((n) => n.id !== note.id))}>
                <X size={13} />
              </button>
            </li>
          ),
        )}
      </ul>
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          const text = added.trim();
          if (text !== "") void save([...current, { text }]).then((ok) => ok && setAdded(""));
        }}
      >
        <input
          aria-label={t("teams.tab.addNote")}
          className={INPUT}
          placeholder={full ? t("teams.tab.notesFull", { max: TEAM_NOTES_MAX }) : t("teams.tab.addNotePlaceholder")}
          maxLength={TEAM_NOTE_MAX}
          disabled={full}
          value={added}
          onChange={(event) => setAdded(event.target.value)}
        />
        <button type="submit" disabled={busy || full || added.trim() === ""} className="shrink-0 rounded-md border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800">
          {t("teams.tab.addNote")}
        </button>
      </form>
    </div>
  );
}
