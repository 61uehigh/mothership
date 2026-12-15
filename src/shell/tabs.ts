import { z } from "zod";

/**
 * ### Tab
 *
 * Something open in the center area. Each kind is rendered by the entry of
 * the same name in `registry.tsx`.
 * - `file.root` is an agent id (its working directory) or `"workspace"`.
 * - `pr.repo` is `owner/name`.
 * - `slack.url` is the message permalink.
 * - `mail.messageId` is a Gmail message id.
 * - `todo.todoId` is the to-do's id; `isNew` marks one being written that is not saved yet.
 */
export type Tab =
  | { kind: "session"; agentId: string }
  | { kind: "changes"; agentId: string }
  | { kind: "compare"; group: string }
  | { kind: "graph" }
  | { kind: "team"; teamId: string; title: string }
  | { kind: "inbox"; questionId?: string }
  /** `line`: a 1-based line to show, from a link to it. */
  | { kind: "file"; root: string; path: string; line?: number }
  | { kind: "pr"; repo: string; number: number }
  | { kind: "doc"; itemId: string; title: string }
  | { kind: "meeting"; itemId: string; title: string }
  | { kind: "todo"; todoId: string; title: string; isNew?: boolean }
  | { kind: "notion"; pageId: string; title: string }
  | { kind: "issue"; issueId: string; title: string }
  /** `since`: show the conversation from this message (a Slack ts) up to `url`'s, not only its thread. */
  | { kind: "slack"; url: string; title: string; since?: string }
  | { kind: "event"; eventId: string; title: string }
  | { kind: "mail"; messageId: string; title: string }
  | { kind: "calendar" }
  | { kind: "daily" }
  | { kind: "settings" }
  | { kind: "agent-limits" }
  | { kind: "system" }
  | { kind: "insights" }
  | { kind: "debug" }
  | { kind: "section"; section: SectionId }
  | { kind: "container"; id: string; name: string };

/**
 * ### TabKind
 *
 * The `kind` of a {@link Tab}.
 */
export type TabKind = Tab["kind"];

/**
 * ### tabKey
 *
 * Opening a tab whose key is already open focuses it instead of adding a
 * second copy.
 *
 * @returns A stable identity for the tab's target.
 */
export function tabKey(tab: Tab): string {
  switch (tab.kind) {
    case "graph":
    case "calendar":
    case "daily":
    case "settings":
    case "agent-limits":
    case "system":
    case "insights":
    case "debug":
      return tab.kind;
    case "inbox":
      return "inbox";
    case "session":
    case "changes":
      return `${tab.kind}:${tab.agentId}`;
    case "compare":
      return `compare:${tab.group}`;
    case "team":
      return `team:${tab.teamId}`;
    case "file":
      return `file:${tab.root}:${tab.path}`;
    case "pr":
      return `pr:${tab.repo}#${tab.number}`;
    case "doc":
      return `doc:${tab.itemId}`;
    case "meeting":
      return `meeting:${tab.itemId}`;
    case "todo":
      return `todo:${tab.todoId}`;
    case "notion":
      return `notion:${tab.pageId}`;
    case "issue":
      return `issue:${tab.issueId}`;
    case "slack":
      return `slack:${tab.url}`;
    case "event":
      return `event:${tab.eventId}`;
    case "mail":
      return `mail:${tab.messageId}`;
    case "section":
      return `section:${tab.section}`;
    case "container":
      return `container:${tab.id}`;
  }
}


/**
 * ### SECTIONS
 *
 * Every section; each can be stacked in a sidebar (see `Sidebars`) and opened
 * full size as a `section` tab.
 */
export const SECTIONS = ["inbox", "todos", "teams", "sessions", "files", "github", "docker", "nuclino", "notion", "meetings", "linear", "slack", "calendar", "gmail", "kakaotalk", "youtubemusic"] as const;

/**
 * ### SectionId
 *
 * One of {@link SECTIONS}.
 */
export type SectionId = (typeof SECTIONS)[number];

/**
 * ### isSectionId
 *
 * Checks a value read from the DOM, storage, or a URL against {@link SECTIONS}.
 */
export function isSectionId(value: unknown): value is SectionId {
  return (SECTIONS as ReadonlyArray<unknown>).includes(value);
}

/**
 * ### COLLAPSED_BY_DEFAULT
 *
 * Sections that start folded, to leave room for the rest.
 */
export const COLLAPSED_BY_DEFAULT: Array<SectionId> = ["docker", "nuclino"];

const text = z.string().min(1);

/** Every tab kind with the fields it needs; a saved tab must match one exactly to be restored. */
const tabSchema: z.ZodType<Tab> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("session"), agentId: text }),
  z.object({ kind: z.literal("changes"), agentId: text }),
  z.object({ kind: z.literal("compare"), group: text }),
  z.object({ kind: z.literal("graph") }),
  z.object({ kind: z.literal("team"), teamId: text, title: z.string() }),
  z.object({ kind: z.literal("inbox"), questionId: text.optional() }),
  z.object({ kind: z.literal("file"), root: text, path: z.string(), line: z.number().int().positive().optional() }),
  z.object({ kind: z.literal("pr"), repo: z.string().regex(/^[^/\s]+\/[^/\s]+$/), number: z.number().int().positive() }),
  z.object({ kind: z.literal("doc"), itemId: text, title: z.string() }),
  z.object({ kind: z.literal("meeting"), itemId: text, title: z.string() }),
  z.object({ kind: z.literal("todo"), todoId: text, title: z.string(), isNew: z.boolean().optional() }),
  z.object({ kind: z.literal("notion"), pageId: text, title: z.string() }),
  z.object({ kind: z.literal("issue"), issueId: text, title: z.string() }),
  z.object({ kind: z.literal("slack"), url: text, title: z.string(), since: z.string().regex(/^\d+\.\d+$/).optional() }),
  z.object({ kind: z.literal("event"), eventId: text, title: z.string() }),
  z.object({ kind: z.literal("mail"), messageId: text, title: z.string() }),
  z.object({ kind: z.literal("calendar") }),
  z.object({ kind: z.literal("daily") }),
  z.object({ kind: z.literal("settings") }),
  z.object({ kind: z.literal("agent-limits") }),
  z.object({ kind: z.literal("system") }),
  z.object({ kind: z.literal("insights") }),
  z.object({ kind: z.literal("debug") }),
  z.object({ kind: z.literal("section"), section: z.enum(SECTIONS) }),
  z.object({ kind: z.literal("container"), id: text, name: z.string() }),
]);

/**
 * ### parseTab
 *
 * Checks a tab restored from storage: a kind this version can draw, with
 * every field it needs. Anything else (a removed kind or section, a stale
 * shape) is dropped, so one bad entry can never break the whole layout.
 *
 * @returns The tab, or `undefined` to drop it.
 */
export function parseTab(value: unknown): Tab | undefined {
  const parsed = tabSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
