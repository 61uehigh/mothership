# mothership roadmap

**Goal**: See scattered work tools (Nuclino, Linear, Slack, Google Calendar) on one screen, and hand off whatever needs doing to an agent right there.

## Phase 1: Agent sessions (done)
- An agent is a long-lived session, stored in SQLite (`.mothership/mothership.db`).
- Conversations continue through each provider's session id: Claude `resume`, Codex `resumeThread`.
- Agent graph plus a conversation panel, updated live over SSE.

## Phase 2: Unified dashboard (done)
- **Home** was a dashboard with these widgets (since Phase 6 they live as sections in the two sidebars):
  - Today (Calendar): the current and next meeting are highlighted; meeting links open directly.
  - My Linear issues: every open issue you are subscribed to (Linear subscribes you to issues you create, are assigned, or are mentioned on, and to ones you subscribe to by hand), urgent and overdue ones first and highlighted. This reads Linear's GraphQL API with `LINEAR_API_KEY`; without the key (or in demo mode) it falls back to issues assigned to you.
  - Slack mentions & DMs: from the last 48 hours.
  - Recent Nuclino docs: recently changed documents.
  - Agents: working, failed, and stopped agents first.
- **Each widget picks its data source** (`via`):
  - `mcp`: calls an MCP server from `mcp.yaml` directly, with no LLM involved, so it is fast and free. Linear and Nuclino use this with API keys.
  - `claude-connector`: relays through a connector you already connected in claude.ai, using a short Haiku session. No app, OAuth setup, or admin approval is needed, but each call uses about $0.007 of Claude usage. Slack and Calendar use this, cached for 10 minutes.
- Results are cached per widget on the server and refreshed periodically; you can also refresh by hand.
- For tools turned off in `mcp.yaml`, Claude agents use the claude.ai connector instead (`claudeConnectors`). Codex agents cannot.
- Every item can be **opened in its own tool** or **handed off to an agent** (a new agent starts with the item as its first message).
- Widget types, order, and options are set in `config/dashboard.yaml`.
- **Shortcut foundation**: a command registry, the ⌘K command palette, search across all tools, and the `?` help.
- **Demo mode**: `pnpm dev:demo` uses an MCP server that imitates the four tools with made-up data (`scripts/demo-mcp.mjs`).
- Known limitations:
  - Slack search cannot tell read from unread, so the widget shows recent messages instead of unread ones.
  - Nuclino `list_items` returns at most 100 items per workspace, not in date order, so a recent document can be missed in a large workspace. "Documents that mention me" has no way to be queried and is on hold.
  - The connector relay needs a `claude` login (an `ANTHROPIC_API_KEY` will not do) and takes a few seconds per refresh.

## Phase 3: Agents working together (done)
- Every agent gets a `mothership` MCP server (`scripts/control-mcp.mjs` → `/api/control`, authenticated with a per-agent token): `list_roles`, `spawn_agent`, `message_agent`, `list_agents`, `get_agent`, `ask_human`, `set_status`, `add_link`.
- When a sub-agent, or an agent that received a message, finishes its turn, the result is **reported back automatically** to the agent that sent the work, which wakes up again. No polling. Reports and system messages never trigger reports of their own, so two agents cannot ping-pong forever.
- The first turn carries a mothership briefing: the agent's role, how to use the tools, and the rule that outward-facing actions need approval through `ask_human`.
- **Inbox** (`/inbox`, `G` → `I`, `N` for the next question, number keys to pick an option), a banner on every screen while a question waits, an Inbox widget on the dashboard, and answering directly in the agent panel. Closing a question without answering tells the agent so.
- Cards show the agent's status note, link tags, and "Needs you".
- Safety limits: 6 turns running at once (one of them kept for the secretary, see Phase 11), sub-agents 3 levels deep, 8 sub-agents per agent, 20 messages to the same agent per 10 minutes.
- Codex agents call MCP tools without approval prompts (`default_tools_approval_mode = "approve"` per server; verified with a Codex lead calling `set_status` and `spawn_agent`).

## Phase 4: Code work (done)
- Per-agent git worktrees (`.mothership/worktrees/`, branch `mothership/<name>-<id>`). The New agent dialog lets you pick the working folder (repository) and whether to use a worktree; the `code_worker` role uses one by default. Sub-agents work in their parent's repository.
- The **Changes** tab in the agent panel shows a diff per file. Select a line (`J`/`K`, `]`/`[` for the next or previous hunk), press `Enter` to comment, and **Send review** delivers the comments to the agent with file, line, and code.
- **Approve and merge** (`⇧A`) commits the agent's uncommitted work, merges it into the original branch with `--no-ff`, and cleans up the worktree and branch. It refuses when the original checkout is on another branch or has uncommitted changes, and aborts on conflicts. **Discard** (`⇧X`) deletes the worktree and branch.
- **Compare run**: give the same task to 2–5 agents such as Claude and Codex, each in its own worktree, and compare them side by side at `/compare`. Merging one discards the rest.
- Shortcut priority (`priority`): shortcuts inside a panel win over page shortcuts.
- Claude agents in a worktree can run shell commands (tests, builds) inside the OS sandbox: writes only inside the worktree, no network, and a command the sandbox cannot contain fails instead of running unsandboxed. Agents without a worktree have no shell.
- Known limitations: only the human can merge; agents have no tool for it. Sandboxed shells cannot install packages from the network.

## Phase 5: Day-to-day convenience (done)
- **Status bar** at the bottom of every screen: Claude 5-hour and weekly limits, Codex 5-hour and weekly limits, CPU, memory, the notification switch, and a clock. Claude numbers update whenever Claude runs (agents and the connector relay), and `↻` checks right away (one Haiku call, about $0.002). Codex numbers are read from the latest record in `~/.codex/sessions`. Numbers older than an hour are dimmed.
- **Browser notifications**: while you are not looking at the tab, a question, or an agent you created finishing or failing, shows a desktop notification. Clicking it opens the relevant screen.
- **Open the working folder**: Terminal and Editor buttons in the agent panel, and `T` (Terminal) / `E` (VS Code) on the Agents screen. Only that agent's own folder can be opened.
- **Custom shortcuts**: on the `?` screen, click a shortcut and press new keys; conflicts are flagged, and you can disable a shortcut or restore its default. Saved to `config/keybindings.yaml`.
- **Mobile**: compact header and status bar; dashboard cards fit the screen width.
- Known limitations: browser notifications need permission, so they were not tested automatically. Instead of an embedded terminal, the macOS Terminal app is opened.

## Phase 6: Workbench layout (done)
- **Everything on one screen**: the left sidebar stacks Sessions, GitHub, and Docker; the right sidebar stacks Calendar, Slack, Linear, and Nuclino. Each section title carries the app's icon (a line icon for Sessions, Explorer, and Nuclino), folds the section, and opens it full size in the center from its expand button. The center stays empty until you pick something; a tab's details (a session's branch and merge actions, a pull request's checks) sit in a column beside it, folded by default and opened with the Details button at the right end of the tab bar. Which sections each sidebar shows, and in what order, is chosen in Settings → Sidebars (drag them between the left, right, and not-shown lists, or use the buttons); a side with nothing in it is hidden, and the Explorer can live in a sidebar too. Settings open from the title bar. Sidebar layout, widths, folded sections, and open tabs are remembered per browser.
- **Settings** open as a tab from the gear in the title bar (`⌘,`), and by themselves with a welcome note on a fresh install. A side menu switches between pages (Agents, Connections, Developer tools, Sidebars, You, General), with an Open config folder button below it for the files behind the advanced settings; it marks the pages that need attention with a dot and remembers the last one; when the center is narrow, the menu becomes a row on top. The Agents and Developer tools pages give the next step when something isn't ready: log in to Claude, Codex, or GitHub in a Terminal window opened for you (or switch accounts), copy the install command, download Docker Desktop, or start Docker, then check again. They show which agents can run, whether the GitHub CLI and Docker are ready, your names and Slack member ID, the time zone (General: this computer's unless you choose one), and how each work tool connects: its own MCP server with a token, a claude.ai connector, or off, with a test that loads the tool's section. Tokens go to `.env.local` and are never sent back to the browser; choices go to `.mothership/settings.json` and win over `config/mcp.yaml` and `config/dashboard.yaml` (except in demo mode). A section whose tool is not connected links to Settings.
- **Desktop app** (`pnpm app:build`): an Electron app for macOS that runs a self-contained build of the server with Electron's own Node, ships the Claude Code and Codex CLIs, keeps your data in Application Support, and opens on a fixed local port so browser-side settings persist. Built as an ad-hoc signed `.dmg`.
- **Installable app**: a web app manifest and generated PNG icons let Chrome (Install) and Safari (Add to Dock) open mothership in its own window with a Dock icon; `pnpm autostart install` adds a macOS LaunchAgent that starts the server at login.
- **Dark and light themes**, dark by default (Settings → General), applied before first paint.
- **Command center** in the title bar (`⌘P`): open tabs, sessions, and files of the current folder, plus a search across tools from 3 characters. Prefixes: `>` commands (`⌘K`), `@` sessions, `#` all tools (`⌘⇧F`).
- **Tabs**: Session, Changes, Compare run, Agent graph, Inbox, File, Pull request, Nuclino doc, Linear issue, Slack message, Calendar event, Calendar (day and week), Docker container. A single click in a list opens a preview tab (italic) that the next preview replaces; a double click pins it, as in VS Code.
- **Sessions**: Claude Code-style list grouped by repository, sub-agents nested under the agent that created them, each with its model, branch, and status. The session tab is the conversation and composer; the right sidebar shows model, workspace (repository, branch, worktree), changes and merge actions, parent and sub-agents, and links.
- **Explorer** opens as a tab from the command center (`⌘P` → Open Explorer, or `G` → `E`). It browses your home folder like Finder: favorites (Home, Desktop, Documents, Downloads, and the repositories in `config/repositories.yaml`), a breadcrumb, hidden files on request, and buttons to open the folder in Finder, Terminal, or VS Code. A session's folder opens in it from **Browse** in the session details. Files open read-only in a viewer that fits their type: images (PNG, JPEG, GIF, WebP, SVG, …), PDFs, video, and audio are shown as they are; Markdown renders with a Preview/Source switch; text and code get syntax highlighting (Shiki) for both themes. Secrets are never shown: `.env` files (except `.env.example`), keys and certificates, `.netrc`, and folders such as `.ssh`, `.aws`, `.gnupg`, `.docker`, and `.config/gh`. Nothing outside the home folder can be reached.
- **GitHub** (through the logged-in `gh` CLI): your pull requests, review requests, assigned issues, and recent runs for the chosen repository, or **All repositories** for your pull requests, review requests, and assigned issues across GitHub. The list holds local checkouts (`config/repositories.yaml` first, then session folders, then the workspace) plus repositories added from your account or organizations; the gear adds or removes them (a removed local one can be restored; choices live in `.mothership/github-repos.json`). The chosen repository is remembered. A pull request tab shows the description, diff, and conversation; its sidebar shows checks and offers "Fix failing checks" and "Address review comments" hand-offs.
- **Docker** (through the local `docker` CLI): containers grouped by compose project with state, ports, and start / stop / restart (stop asks first). A container tab shows ports, mounts, networks, environment variable names (never values), and logs that can follow.
- **Questions from agents** sit at the top of Sessions under "Needs you"; the Inbox tab (the Sessions header button or `G` → `I`) also keeps answered ones.
- **Work tools**: Nuclino, Linear, Slack, and Calendar sections. Everything opens as a tab inside mothership: Nuclino docs and Linear issues with rendered Markdown and comments; Slack messages with their whole thread (the opened reply highlighted), files, and reactions; calendar events with time, meeting link, place, guests and their replies, and the description. Each tab links to its own app and can be handed off to an agent. Slack and Calendar details go through the claude.ai connector, so each is cached for ten minutes; the reload button fetches it fresh.
- **Acting from mothership**: reply in a Slack thread or send to the conversation (optionally also to the channel) and add emoji reactions; comment on a Linear issue, reply in a comment thread, and add or remove emoji reactions (reactions use Linear's GraphQL API with `LINEAR_API_KEY`, since the Linear MCP server has none); answer calendar invitations Yes / Maybe / No. Slack and Calendar actions go through the claude.ai connector relay, so each costs a little Claude usage; the Slack connector cannot remove reactions.
- **Mentions are highlighted** in Slack messages, Linear issues and comments, and Nuclino docs: other people in blue, you in amber. Slack mentions are matched by member id (`userId` on the slack widget), Linear ones by your username; Nuclino exports mentions as plain names, so your names from `me.names` in `config/dashboard.yaml` are highlighted wherever they appear.
- **Calendar day and week view** (`G` → `C`, or the button in the Calendar section): weeks start on Monday, with an all-day row, an hourly grid where overlapping events sit side by side, and a line at the current time. Declined events are struck through and unanswered invitations are dashed; a click opens the event.
- Each section header shows when its data was loaded next to the refresh button; the source note (for example, that a refresh uses a little Claude usage) is in the tooltip.
- Sessions can be **archived** (hidden in a collapsed Archived group; new work restores them) or **deleted** (history removed; an active worktree and its branch are discarded after a confirmation). Hover a session in the list, or use the session sidebar.
- Old links (`/agents?agent=`, `/inbox?q=`, `/compare?group=`) open the matching tab, so links from notifications keep working.
- Known limitations: files are read-only; `⌘W` and `⌘1–9` belong to the browser, so tabs close with `⌥W` and switch with `⌥[` / `⌥]`; images hosted inside Linear may not load because they need Linear authentication.

## Phase 7: Review hardening (done)
- **Request guard** (`src/proxy.ts`): only local hosts are answered (no DNS rebinding), and requests that change something must come from mothership's own pages, so other websites cannot send Slack messages, start agents, or read files through your browser.
- **Connector relay**: the relay forces the exact tool and arguments it was asked for, so text inside a message cannot redirect a call. Deadlines are passed down as cancellation; writes (send, reply, react, RSVP) are never cut off midway, and a timeout says the action may still have gone through.
- **Sub-agents** get no more than their parent: only the parent's MCP servers, and they work in the parent's folder (inside its worktree when it has one).
- **Agent runtime** split into a turn scheduler and a worktree service: stopping records "interrupted", merge/discard/delete never overlap a turn or each other, reports to retired agents are skipped, and one broken live-update subscriber no longer affects turns.
- **Secrets**: more credential files and shell histories are hidden from the Explorer.
- **UI**: one fetch hook that drops stale responses, shared modal (native dialog with focus handling), segmented controls and tabs usable from the keyboard, unsent replies kept across tab switches, Docker polling paused while folded or hidden.
- **Tests**: `pnpm test` (Vitest) for parsers, mentions, secret paths, and the request guard.

## Phase 8: Lead-centered sessions (done)
- **You start leads, not agents**: a new session asks what should get done, in which folder, and who leads it. A lead takes it on and creates the sub-agents the work needs, choosing each one's role, provider, and model (e.g. a Codex code worker in its own worktree, Claude for research, Codex at low effort for lookups). Role, provider, model, worktree, and compare runs are still under More options. Hand-offs from the sidebar start a lead too.
- **Claude or Codex leads**: the New session dialog's face has a lead picker: Claude (Opus, high effort by default) or Codex (its own config's model and effort by default), each with a model and effort. The lead you start a session with is remembered as your default lead, which Settings → Agents → Default lead also shows and changes; hand-offs (sidebar items, to-dos and meeting follow-ups, pull request fixes) open the same dialog with it, and developer-mode feedback sessions use it too. A backend that isn't ready (no login or key) is disabled with the reason and a link to Settings → Agents; if your default isn't ready, the dialog starts with one that is. A Codex lead gets the same briefing and mothership tools (`spawn_agent`, `message_agent`, `ask_human`, `set_status`, `add_link`), works in the chosen folder or worktree in Codex's sandbox (writes only inside it), and reports team status like a Claude lead. What it can't do is listed under the picker and dimmed in the session's Tools: no built-in sub-agents, no Allow git, no claude.ai connectors; an imported Codex session continues its thread rather than a fork. The session list (tooltip), team tree, and header say which backend and model lead each session.
- **The session list shows only leads**, each with a summary of its team ("2 sub-agents, 1 working"); a question from any sub-agent marks its lead with "Needs you".
- **Claude's own sub-agents** (its Agent tool) are on too, and run in the foreground so they finish inside the lead's turn. mothership only reads them: they appear in the agent graph as dashed, read-only cards hanging off the agent that ran them (task, type, steps, the start of the report; live while they run), the session header's "Team" button opens the graph, and the conversation notes when each starts and finishes. They are Claude only and short-lived; for another provider, a worktree, or a session you can talk to, the lead uses `spawn_agent`.
- **Import a session** (the download button in Sessions): pick a recent Claude Code or Codex session from this Mac and continue it here as a lead. A Claude session is forked, so the original stays as it is in Claude Code; Codex cannot fork, so the same thread continues (don't use it in Codex at the same time), and a Codex session already imported can't be imported again. The earlier conversation, tool calls and results included, shows as read-only history above a note, and the first new turn gets mothership's briefing. Headless runs (mothership's own agents and connector relay) are left out of the list.
- **Each lead shows its team** as a live tree above the conversation (and in the details column): role, model, branch, current status note, and whether it needs you. Clicking a sub-agent opens its conversation, which links back to its lead.

## Phase 9: Seeing what agents do (done)
- **Tool cards** in the conversation, for Claude and Codex alike: "Read src/features/sessions/model/Agent.ts", "Edit FileService.ts +3 −1", "Run pnpm test", "Slack · send message #general", "Start sub-agent fixer · code_worker". Each shows whether it worked; expanding it shows the input (a diff for edits) and what the tool returned (kept up to 4,000 characters). More than three calls in a row fold into "Used 7 tools: Read ×4, Edit ×2, Run" with the latest still visible.
- **Tools** in the details column: what the session can use (files and web, shell, Claude sub-agents, mothership collaboration, each MCP server, claude.ai connectors), dimmed with the reason when it can't, and how often it has used each.
- **Allow git** (per session, Claude only; in More options when starting one, or the session's details): plain `git` commands run in the session's folder outside the sandbox, so commits, history edits, fetch, and push work. Every push stops and asks you (Allow / Deny in "Needs you"); mothership enforces this itself, so the agent cannot skip it. To keep git from running anything else, commands may not be chained or redirected, options such as `-C`/`-c` and `git config` are refused, repository hooks are off, and files inside `.git` cannot be edited. Other shell commands stay blocked (or sandboxed in a worktree). Sub-agents never inherit it.
- Sessions without a worktree have no shell at all: Bash is removed from Claude's tools (for its sub-agents too), since Claude Code otherwise still ran commands it judged read-only.
- **Surviving restarts**: when mothership quits, is updated, or restarts mid-turn, the sessions that were working show "Stopped by restart" (not Failed, not "exit code 143") with a Continue button that resumes the conversation (Claude resume, Codex `resumeThread`) with a note that the turn was cut off; continuing a lead continues its stopped sub-agents, whose results still report back. Settings → Agents can continue them automatically on start (off by default). `pnpm app:install` waits for working sessions before replacing the app (`--force` stops them), and ⌘Q asks "N sessions are working. Quit anyway?".

## Phase 10: Teams (done)
The first of four phases in `docs/TEAMS.md` (teams, the secretary, team screens, a Gemini adapter); the secretary is Phase 11.
- **A team is settings plus notes, not an agent**: a name, a one-paragraph charter, a lead (provider, model, effort), optionally a folder, the MCP servers its agents may use, whether each piece of work gets its own worktree, Allow git, and notes. Teams are kept in `.mothership/teams.json`. Nothing keeps running for a team, so it costs nothing while it has no work.
- **A team is a project or a function**: one for a repository has that folder; one for a function (code review, frontend, infrastructure) has none and works wherever its work is, so what it learns about that kind of work gathers in its notes. Each piece of work for it names its folder, or starts in your default folder.
- **Each piece of work is a new lead session** started from the team's settings. The lead's first-turn briefing carries the team's charter and notes, so what one piece of work learned reaches the next through the notes, not through a long conversation. Sub-agents get nothing team-specific; they belong to a team through their lead.
- **Settings → Workspace → Teams**: create, edit, archive, and restore teams; the folder and lead pickers are the ones the New session dialog uses, and a team's notes are edited here, one line each. An archived team keeps its sessions and takes no new work.
- **New session → Team** (shown once you have a team): picking one fills in the folder, lead, worktree, and Allow git, which you can still change for this piece of work, and starts the session as that team's work. The MCP servers always come from the team.
- **Teams section** in the sidebar (above Sessions by default): team → pieces of work → sub-agents, with a summary on each team's row ("2 working, 1 needs you") and + to give it work. Sessions lists the sessions that belong to no team; archived work of any kind is restored or deleted from Sessions' Archived group.
- **Agent graph as a tree with you at the top**: you → teams → each team's leads → their sub-agents (a lead of no team hangs off you), drawn as round nodes joined by lines instead of cards in columns. A node's ring shows its status and its icon colour the backend; hovering one shows the full card, clicking it opens the session (a team opens its settings). Messages travel along the lines as they are sent: purple for a message, green for a report or a finished turn coming back to you, amber for a question to you, each with the start of its text. The line above an agent that is working moves, and every line shows how many messages crossed it each way ("↓2 ↑1", with the latest text on hover). "Replay recent messages" sends the last dozen across again. The tree shrinks to fit the tab, and archived sessions are left out unless you ask for them. The layout, the path a message takes, and the counts are pure functions in `sessions/model/GraphTree.ts`; a node between you and the teams (`hubId`) is already supported for the secretary.
- **Underneath**: `features/teams` holds the model (`Team`, `teamBriefing`, and the pure functions that derive a team's work and summary from the session list), `TeamStore`, and `TeamsService` (create, update, archive, give a team work), which starts sessions through a function the composition root passes in. Sessions know nothing about teams: a session carries a `teamId` and an optional briefing from whoever created it (`agents.team_id`, `agents.briefing`; an existing database gains both columns when it opens). `POST /api/teams/:id/assignments` gives a team work and refuses an archived or paused team.
- **Not built yet**: deleting a team for good.

## Phase 11: Secretary (done)
The second phase in `docs/TEAMS.md`: one session you talk to, which gives your requests to teams.
- **The secretary is one session, always kept** (`Agent.origin: "secretary"`): made the first time you open it, never archived or deleted. It works in a folder of its own (`.mothership/secretary/`) that is not a repository, so it has no shell; it may use every enabled MCP server. What should outlive a conversation it writes to `notes.md` there.
- **It works through teams, not sub-agents**: `assign_to_team` starts a new lead session for a team with the secretary as the sender, so the lead's result is reported back to it, and it tells you what came of it. `spawn_agent` is refused for it. Follow-ups to work already given go to that lead with `message_agent`.
- **Three more control tools**: `list_teams` (the secretary and team leads), `assign_to_team` (the secretary only; work between teams goes through it), and `add_team_note` (a team's lead only, for its own team: one line of at most 500 characters, up to 50 notes, no duplicates). A lead's briefing tells it to add what the next lead must know. `assign_to_team` takes a `folder` for a team with none of its own, and drops the worktree when the folder is not a git repository.
- **Languages**: the secretary answers you in the language you write in and writes to teams in English, putting their reports in your language itself.
- **A run slot kept for it**: of the 6 turns that run at once, other agents leave one free while the secretary is not running, so what you say to it never waits behind the teams' work.
- **Secretary's tab**: its session, opened from the row at the top of the Teams section. Above the conversation is every team with what it is doing now; in the conversation are the open questions of every session, so you answer them where you talk. Questions and approvals still come to you directly: the secretary cannot answer for you.
- **New conversation** (the tab's header): the provider conversation is forgotten and the next turn starts from the briefing and `notes.md`; what was said stays above a line as history. It is also when a change in Settings → Agents → Secretary applies (backend, model, effort; Claude Sonnet until chosen) and "Ask me before giving work to a team" (off by default).
- **Agent graph**: you → the secretary → teams → leads → their sub-agents.
- **Underneath**: `features/teams` has `Secretary.ts` (the briefing, `teamToolRefusal`, `noteRefusal`, `teamListing`) and `SecretaryService` (make once, start afresh); sessions only know the origin, `AgentRuntime.startAfresh`, and the kept slot in `mayStartTurn`.
- **Not built yet**: choosing the secretary's MCP servers, and gathering several reports into one turn.

## Phase 12: Team tab (done)
The third phase in `docs/TEAMS.md`: one page per team.
- **Team tab**: opened from the team's name in the Teams section (the arrow beside it now folds its work), from its node in the agent graph, and from its chip above the secretary's conversation. It shows the charter and settings in a line, the work, the notes, and the usage; the settings themselves are still changed in Settings → Workspace → Teams.
- **Work in three groups**: in progress (someone is working, or a question waits for you), waiting for review (nobody is working and its worktree still holds changes; Review changes opens them), and done (everything else, archived work included). Each row shows the lead, how many sub-agents it has, and what the piece of work has used.
- **Notes edited in place**: add, change, or delete a line; each change is saved at once. This is where you correct what leads wrote with `add_team_note`.
- **Usage**: tokens, turns, and cost of the team's sessions, sub-agents included, for the last 7 days and ever. Under a subscription login the cost is an estimate at API prices and says so. It counts finished turns whose usage the provider reported; a deleted session's turns are gone.
- **Pause** / **Take work again**: a paused team takes no new work, from you or the secretary; what is in progress goes on.
- **Stop all**: stops every running turn of the team's sessions as one halt. Stopping them one by one would not halt a team, because a stopped sub-agent's report starts its lead again; here a session stopped together with its sender sends it no report (a report to the secretary still goes). It does not pause the team.
- **Underneath**: `teamWork.ts` has `workStage`, `teamSessions`, and `teamUsage`; `GET /api/teams/[id]/usage` and `POST /api/teams/[id]/stop`; `TurnScheduler.stopAll`.

## Phase 13: Gemini (done)
The fourth phase in `docs/TEAMS.md`: a third backend, added so the secretary (or any session) can run on Gemini.
- **Which CLI**: Google's Antigravity CLI (`agy`). Since June 18, 2026 the Gemini CLI no longer takes a personal Google login (free, AI Pro, or Ultra), only paid API keys and enterprise licences; personal plans moved to Antigravity.
- **How it is driven**: `agy acp --sandbox`, the CLI's Agent Client Protocol server (JSON-RPC over stdin and stdout), one process per turn. ACP was chosen over headless mode (`agy -p --output-format stream-json`) because headless mode takes MCP servers only from files in your home or the working folder, and mothership gives every session its own control server with its own token. In ACP the client passes the servers when it opens the session, so nothing is written to your Antigravity config.
- **The checks `docs/TEAMS.md` asked for**: a conversation is continued by id (`session/resume`); stdio MCP servers go in `session/new`; progress streams as `session/update`; and the adapter answers the CLI's permission requests itself, each answer for that one call, so your saved Antigravity rules do not change.
- **What a session may do** (`permissionAnswer`): tools of the MCP servers mothership gave it (the CLI also loads the servers in your own Antigravity config; their tools are refused); reading, searching, and changing files inside its folder, and web search; a shell command only in its own worktree, and never one that asks to leave the CLI's sandbox. Anything naming a file outside the folder is refused, and so are the CLI's own sub-agents, schedules, and workflows.
- **After a refusal**: the CLI ends the turn when a call is refused, before the agent can answer. The adapter then carries the turn on with a note saying which call was refused and why, up to three times, and fails the turn if the agent keeps asking.
- **Model and effort**: set through the session's `model` and `thought_level` options. `agy models` prints each model once per thinking level (`gemini-4-hydrogen-high`); the picker lists each model once and effort picks the level. A model the CLI does not offer fails the turn and names what is offered.
- **Tool calls**: an MCP call arrives as the CLI's own `call_mcp_tool` and is recorded as `mcp__<server>__<tool>`, like Claude's; `read_file`, `write_file`, `edit_file`, `run_command`, and `search_web` are worded in the conversation like the other backends' tools.
- **Usage**: a turn's tokens, as the CLI reports them. No cost is recorded (the CLI gives none), so a Gemini turn shows tokens only and adds nothing to a team's dollar figure.
- **Capabilities**: none of git access, claude.ai connectors, native sub-agents, or imports.
- **Settings → Agents → Google**: whether the CLI is installed (`not-installed`, with Google's install command to copy; mothership does not run it) and signed in (`agy login --status`), and Log in with Google, which opens `agy login` in a terminal.
- **Underneath**: `adapters/geminiAdapter.ts` (the turn), `acpConnection.ts` (JSON-RPC over a child process), `geminiAcp.ts` (pure: updates to events, the permission answer, model and level matching, usage, MCP server shape), `geminiCli.ts` (login check, model list), `agyCommand` (`MOTHERSHIP_AGY_PATH`, else `~/.local/bin/agy`, else `PATH`).
- **Checked against** `agy` 1.5.31 with a Google login: a session started the control server from what the adapter passed and called `list_agents`; a second message resumed the conversation; a shell command in a session without a worktree and a read of `/etc/hosts` were asked about and refused. The secretary was run on it too: it listed the teams, gave Docs crew a piece of work with `assign_to_team`, kept its notes file, and summarised the team's report when it came back, in the language it was asked in. Not seen: the CLI's own reads of its data folder (`~/.gemini/antigravity-cli`), which it does without asking.
- **Known limits**: answers were slow on the Starter quota (one to three minutes per model call while Google's servers answered `503 No capacity available` and the CLI retried); the CLI reads its own copy of each MCP tool's description before first using it, which shows as file reads in the conversation; `edit_file` and `search_web` were not seen in a real turn (their inputs are as the model described them); the CLI's tool names can change between versions, and an unknown tool is shown by its name and refused unless it is a file or web kind.
- **Not built yet**: an API key instead of a login, the CLI's own sub-agents, and importing an Antigravity conversation.

## Keyboard shortcuts

### Principles
- **Every feature is a registered command**, and shortcuts, the command palette, and buttons all call the same command. A new feature shows up in the palette and gets its shortcut the moment it registers a command.
- **Works with any keyboard layout, including Korean input**: keys are matched by `event.code` (physical key position), not `event.key`, and key presses during IME composition (`isComposing`) are ignored.
- While a text field has focus, single-key shortcuts are off and only modifier combinations work.
- `mod` maps to ⌘ on macOS and Ctrl on Windows and Linux.
- Shortcuts are discoverable: in button tooltips, next to palette items, and in the `?` help.
- When the same key is bound in two places, the higher `priority` wins, then the most recently registered command.

### Current keymap
| Where | Keys | Action |
|---|---|---|
| Everywhere | ⌘P | Command center: tabs, sessions, files, tools |
| Everywhere | ⌘K / ⌘⇧P | Commands |
| Everywhere | ⌘⇧F | Search all tools (Linear, Slack, Nuclino, Notion, Calendar) |
| Everywhere | ? | Keyboard shortcuts (view and change) |
| Everywhere | C | New session |
| Everywhere | G → A / I / C | Open Agent graph / Inbox / Calendar |
| Everywhere | G → S / G | Unfold Sessions / GitHub |
| Everywhere | G → E | Open Explorer |
| Everywhere | G → T | Open Terminal in the active session's or file's folder (else the workspace) |
| Everywhere | ⌘B / ⌘⌥B | Toggle left / right sidebar |
| Sidebar section | ⌥⇧↑ / ⌥⇧↓ | Move the focused section up / down (or drag its header) |
| Sidebar section | ⌥⇧← / ⌥⇧→ | Move the focused section to the left / right sidebar |
| Everywhere | ⌥W | Close tab |
| Everywhere | ⌥[ / ⌥] | Previous / next tab |
| Everywhere | N | Next question waiting for you |
| Everywhere | ⇧T | New to-do with notes |
| Everywhere | G → D | Daily: plan, done, standup |
| Daily, Todo | J / K, X, T, M, S, B | Move between to-dos; check off; plan for today, the next workday, someday; mark blocked |
| Daily | [ / ], C | Previous / next day; copy the standup |
| Session | R | Write to the session |
| Session | ⌘. | Stop the running turn |
| Session | T / E | Open the session folder in Terminal / VS Code |
| Inbox | J / K | Next / previous question |
| Inbox | 1–6 | Answer with that option |
| Inbox | R | Write your own answer |
| Inbox | ⇧X | Close without answering |
| Changes | J / K, ] / [ | Next / previous line, next / previous hunk |
| Changes | Enter | Comment on the selected line |
| Changes | ⇧A / ⇧X | Approve and merge / discard |
| Compare | ← → (H / L) | Previous / next attempt |
| Compare | ⇧A / ⇧X | Merge / discard the selected attempt |

### Customizing
- Change a shortcut from `?`: click it and press the new keys (press two keys in a row for a sequence such as `G D`). Overrides are stored by command id in `config/keybindings.yaml`; an empty list disables a shortcut.
- Edits to the file take effect on the next page load.

### Planned, not built yet
- ⌘P: quickly jump to an agent by name or role.
- ⌘1–9: jump to pinned agents; `P` to pin.
- Graph navigation with arrow keys (parent, first child, siblings) and `⇧C` to create a sub-agent of the selected agent.
- In the message box: `↑` to recall the last message, `@` to mention an agent or role, and slash commands (`/model`, `/effort`, `/stop`, `/fork`).
- A Usage page (`G` → `U`).
