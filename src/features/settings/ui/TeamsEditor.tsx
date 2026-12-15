"use client";

import { Archive, ArchiveRestore, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";
import { AGENT_CAPABILITIES, AGENT_KIND_LABELS, kindsWith, namesOf } from "@/features/sessions/model/AgentEvents";
import { DEFAULT_LEAD, leadLabel, type LeadChoice, type LeadOptions } from "@/features/sessions/model/Lead";
import { TEAM_CHARTER_MAX, TEAM_NAME_MAX, TEAM_NOTE_MAX, TEAM_NOTES_MAX, type Team } from "@/features/teams/model/Team";
import { SETTINGS_BUTTON, SETTINGS_SAVE_BUTTON } from "@/features/settings/ui/settingsLayout";
import { LeadPicker } from "@/shell/LeadPicker";
import { afterTeamChange, useTeams } from "@/shell/teams";
import { FIELD_CLASS } from "@/ui/fields";
import { FolderField } from "@/ui/FolderField";
import { GroupHeader } from "@/ui/GroupHeader";
import { ICON_BUTTON } from "@/ui/iconButtons";
import { useT } from "@/ui/i18n/useT";
import { reportFailure } from "@/ui/notices";
import { fetchJson, jsonRequest, useJson } from "@/ui/useJson";

/** A note being edited: `key` keeps its row steady while you type; `id` is the saved note it edits, if any. */
type NoteDraft = { key: string; id: string | undefined; text: string };

type Draft = {
  name: string;
  charter: string;
  folder: string;
  lead: LeadChoice;
  /** `undefined`: every enabled server. */
  mcp: Array<string> | undefined;
  worktree: boolean;
  allowGit: boolean;
  notes: Array<NoteDraft>;
};

function draftOf(team: Team | undefined, lead: LeadChoice): Draft {
  if (team === undefined) return { name: "", charter: "", folder: "", lead, mcp: undefined, worktree: true, allowGit: false, notes: [] };
  const { name, charter, mcp, worktree, allowGit } = team;
  return { name, charter, folder: team.folder ?? "", lead: team.lead, mcp, worktree, allowGit, notes: team.notes.map((note) => ({ key: note.id, id: note.id, text: note.text })) };
}

/** A team's settings as a form: a new team when `team` is left out. Notes are edited only on a team that exists. */
function TeamForm({
  team,
  mcpServers,
  leadOptions,
  onDone,
  onOpenAgents,
}: {
  team: Team | undefined;
  mcpServers: Array<string>;
  leadOptions: LeadOptions | undefined;
  /** The form is finished: saved, or cancelled. */
  onDone: () => void;
  onOpenAgents: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(() => draftOf(team, leadOptions?.saved ?? DEFAULT_LEAD));
  const [error, setError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const { gitAccess } = AGENT_CAPABILITIES[draft.lead.provider];
  // A server the team lists stays offered even when it is turned off now, so saving does not drop it unseen.
  const servers = [...new Set([...mcpServers, ...(draft.mcp ?? [])])].sort();

  async function submit() {
    setSaving(true);
    setError(undefined);
    const settings = {
      name: draft.name,
      charter: draft.charter,
      folder: draft.folder,
      lead: draft.lead,
      mcp: draft.mcp ?? null,
      worktree: draft.worktree,
      allowGit: draft.allowGit && gitAccess,
    };
    const result = await afterTeamChange(
      team === undefined
        ? fetchJson<Team>("/api/teams", jsonRequest("POST", settings))
        : fetchJson<Team>(`/api/teams/${team.id}`, jsonRequest("PATCH", { ...settings, notes: draft.notes.map(({ id, text }) => ({ id, text })) })),
    );
    setSaving(false);
    if (result.ok) onDone();
    else setError(result.error);
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-zinc-500">
        {t("settings.teams.name")}
        <input className={FIELD_CLASS} autoFocus={team === undefined} maxLength={TEAM_NAME_MAX} placeholder={t("settings.teams.namePlaceholder")} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
      </label>

      <label className="flex flex-col gap-1 text-xs text-zinc-500">
        {t("settings.teams.charter")}
        <textarea className={`${FIELD_CLASS} min-h-20`} maxLength={TEAM_CHARTER_MAX} placeholder={t("settings.teams.charterPlaceholder")} value={draft.charter} onChange={(e) => set({ charter: e.target.value })} />
        <span>{t("settings.teams.charterHint")}</span>
      </label>

      <label className="flex flex-col gap-1 text-xs text-zinc-500">
        {t("settings.teams.folder")}
        <FolderField className={`${FIELD_CLASS} font-mono`} value={draft.folder} onChange={(folder) => set({ folder })} onError={setError} />
        <span>{t("settings.teams.folderHint")}</span>
      </label>

      <LeadPicker value={draft.lead} onChange={(lead) => set({ lead })} options={leadOptions} lead onOpenSettings={onOpenAgents} />

      <div className="flex flex-col gap-1.5 rounded-md border border-zinc-200 p-2.5 text-sm dark:border-zinc-700">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.worktree} onChange={(e) => set({ worktree: e.target.checked })} />
          {t("settings.teams.worktree")} <span className="text-xs text-zinc-500">{t("settings.teams.worktreeNote")}</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.allowGit && gitAccess} disabled={!gitAccess} onChange={(e) => set({ allowGit: e.target.checked })} />
          {t("sessions.common.allowGit")}{" "}
          <span className="text-xs text-zinc-500">
            {gitAccess
              ? t(AGENT_CAPABILITIES[draft.lead.provider].asksBeforePush ? "sessions.common.gitAccessNote" : "sessions.common.gitAccessNoteUnasked")
              : t("sessions.new.gitUnavailable", { kinds: namesOf(kindsWith("gitAccess")), provider: AGENT_KIND_LABELS[draft.lead.provider] })}
          </span>
        </label>
      </div>

      <fieldset className="flex flex-col gap-1.5 text-sm">
        <legend className="mb-1 text-xs text-zinc-500">{t("settings.teams.mcp")}</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.mcp === undefined} onChange={(e) => set({ mcp: e.target.checked ? undefined : servers })} />
          {t("settings.teams.mcpAll")}
        </label>
        {draft.mcp !== undefined && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6 text-xs">
            {servers.length === 0 && <span className="text-zinc-500">{t("settings.teams.mcpNone")}</span>}
            {servers.map((server) => (
              <label key={server} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.mcp?.includes(server) === true}
                  onChange={(e) => set({ mcp: e.target.checked ? [...(draft.mcp ?? []), server] : (draft.mcp ?? []).filter((name) => name !== server) })}
                />
                {server}
              </label>
            ))}
          </div>
        )}
        <span className="text-xs text-zinc-500">{t("settings.teams.mcpHint")}</span>
      </fieldset>

      {team !== undefined && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-xs text-zinc-500">{t("settings.teams.notes")}</legend>
          {draft.notes.map((note, index) => (
            <div key={note.key} className="flex items-center gap-1">
              <input
                aria-label={t("settings.teams.noteNumbered", { number: index + 1 })}
                className={FIELD_CLASS}
                maxLength={TEAM_NOTE_MAX}
                placeholder={t("settings.teams.notePlaceholder")}
                value={note.text}
                onChange={(e) => set({ notes: draft.notes.map((n) => (n.key === note.key ? { ...n, text: e.target.value } : n)) })}
              />
              <button type="button" aria-label={t("settings.teams.removeNote", { number: index + 1 })} title={t("settings.teams.removeNoteTitle")} className={ICON_BUTTON} onClick={() => set({ notes: draft.notes.filter((n) => n.key !== note.key) })}>
                <X size={14} />
              </button>
            </div>
          ))}
          <div>
            <button type="button" className={SETTINGS_BUTTON} disabled={draft.notes.length >= TEAM_NOTES_MAX} onClick={() => set({ notes: [...draft.notes, { key: crypto.randomUUID(), id: undefined, text: "" }] })}>
              <Plus size={12} aria-hidden />
              {t("settings.teams.addNote")}
            </button>
          </div>
          <span className="text-xs text-zinc-500">{t("settings.teams.notesHint")}</span>
        </fieldset>
      )}

      {error !== undefined && (
        <p role="alert" className="whitespace-pre-wrap text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2">
        <button type="submit" disabled={saving || draft.name.trim() === ""} className={SETTINGS_SAVE_BUTTON}>
          {team === undefined ? t("settings.teams.create") : t("settings.save")}
        </button>
        <button type="button" disabled={saving} className={SETTINGS_BUTTON} onClick={onDone}>
          {t("ui.cancel")}
        </button>
      </div>
    </form>
  );
}

/** Archives a team or brings it back; a failure shows as a notice. */
function setTeamArchived(team: Team, archived: boolean, failed: string): void {
  void afterTeamChange(fetchJson<Team>(`/api/teams/${team.id}`, jsonRequest("PATCH", { archived }))).then((result) => reportFailure(failed, result));
}

/**
 * ### TeamsEditor
 *
 * Settings → Workspace → Teams: the teams you give work to. Each is a
 * folder, a lead, the tools it may use, and notes; here you make, change,
 * and archive them. Only you can: a team's settings are the most its agents
 * may do, so no agent edits them.
 *
 * @param onOpenAgents - Opens Settings → Agents, for a lead that is not set up.
 */
export function TeamsEditor({ onOpenAgents }: { onOpenAgents: () => void }) {
  const t = useT();
  const teams = useTeams();
  const leadOptions = useJson<LeadOptions>("/api/leads").data;
  /** The team whose form is open, `"new"` for a new team's. */
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [showArchived, setShowArchived] = useState(false);
  const all = teams.data?.teams ?? [];
  const mcpServers = teams.data?.mcpServers ?? [];
  const active = all.filter((team) => team.archivedAt === undefined);
  const archived = all.filter((team) => team.archivedAt !== undefined);
  const form = (team: Team | undefined) => <TeamForm team={team} mcpServers={mcpServers} leadOptions={leadOptions} onDone={() => setEditing(undefined)} onOpenAgents={onOpenAgents} />;

  function summary(team: Team) {
    return [
      leadLabel(team.lead),
      team.worktree ? t("sessions.common.worktree") : undefined,
      team.allowGit ? "git" : undefined,
      team.mcp === undefined ? t("settings.teams.meta.mcpAll") : t(team.mcp.length === 1 ? "settings.teams.meta.mcp.one" : "settings.teams.meta.mcp.other", { count: team.mcp.length }),
      team.notes.length === 0 ? undefined : t(team.notes.length === 1 ? "settings.teams.meta.notes.one" : "settings.teams.meta.notes.other", { count: team.notes.length }),
    ]
      .filter(Boolean)
      .join(" · ");
  }

  function card(team: Team) {
    const isArchived = team.archivedAt !== undefined;
    return (
      <li key={team.id}>
        {editing === team.id ? (
          form(team)
        ) : (
          <div className="flex items-start gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm">
                <span className="truncate">{team.name}</span>
                {team.paused && <span className="shrink-0 rounded-full bg-amber-100 px-1.5 text-[10px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">{t("settings.teams.paused")}</span>}
              </p>
              {team.charter !== "" && <p className="line-clamp-2 whitespace-pre-wrap text-xs text-zinc-500">{team.charter}</p>}
              {team.folder === undefined ? (
                <p className="mt-1 truncate text-[11px] text-zinc-500">{t("settings.teams.anyFolder")}</p>
              ) : (
                <p className="mt-1 truncate font-mono text-[11px] text-zinc-500" title={team.folder}>
                  {team.folder}
                </p>
              )}
              <p className="truncate text-[11px] text-zinc-500">{summary(team)}</p>
            </div>
            {isArchived ? (
              <button type="button" className={SETTINGS_BUTTON} aria-label={t("settings.teams.restoreNamed", { name: team.name })} onClick={() => setTeamArchived(team, false, t("settings.teams.restoreFailed"))}>
                <ArchiveRestore size={12} aria-hidden />
                {t("settings.teams.restore")}
              </button>
            ) : (
              <>
                <button type="button" className={SETTINGS_BUTTON} aria-label={t("settings.teams.editNamed", { name: team.name })} onClick={() => setEditing(team.id)}>
                  <Pencil size={12} aria-hidden />
                  {t("settings.teams.edit")}
                </button>
                <button type="button" className={SETTINGS_BUTTON} aria-label={t("settings.teams.archiveNamed", { name: team.name })} onClick={() => setTeamArchived(team, true, t("settings.teams.archiveFailed"))}>
                  <Archive size={12} aria-hidden />
                  {t("settings.teams.archive")}
                </button>
              </>
            )}
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {teams.error !== undefined && (
        <p role="alert" className="whitespace-pre-wrap text-xs text-red-600 dark:text-red-400">
          {teams.error}
        </p>
      )}
      {teams.data === undefined && teams.error === undefined && <p className="text-xs text-zinc-500">{t("settings.teams.reading")}</p>}
      {teams.data !== undefined && active.length === 0 && editing !== "new" && <p className="text-xs text-zinc-500">{t("settings.teams.empty")}</p>}
      {active.length > 0 && <ul className="flex flex-col gap-2">{active.map(card)}</ul>}
      {editing === "new" ? (
        form(undefined)
      ) : (
        <div>
          <button type="button" className={SETTINGS_BUTTON} disabled={teams.data === undefined} onClick={() => setEditing("new")}>
            <Plus size={12} aria-hidden />
            {t("settings.teams.new")}
          </button>
        </div>
      )}
      {archived.length > 0 && (
        <section className="border-t border-zinc-200 pt-1 dark:border-zinc-800">
          <GroupHeader title={t("settings.teams.archived")} count={archived.length} open={showArchived} onToggle={() => setShowArchived((open) => !open)} />
          {showArchived && <ul className="mt-1 flex flex-col gap-2">{archived.map(card)}</ul>}
        </section>
      )}
    </div>
  );
}
