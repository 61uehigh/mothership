import { z } from "zod";
import { errorResponse, parseBody } from "@/app/api/_lib/http";
import { AGENT_KINDS, EFFORTS } from "@/features/sessions/model/AgentEvents";
import { loadRoles } from "@/features/sessions/server/roles";
import { checkProviders } from "@/features/sessions/server/providerChecks";
import { providerRefusal, rolesForAgents } from "@/features/sessions/model/Roles";
import { optionalFolderSchema } from "@/app/api/_lib/folderSchema";
import { getRuntime, getTeams } from "@/composition/server";
import { teamListing, teamToolRefusal } from "@/features/teams/model/Secretary";
import { HttpError } from "@/platform/http/HttpError";
import { RuntimeLimitError } from "@/features/sessions/server/runtime/RuntimeLimitError";
import { errorMessage } from "@/lib/errors";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list_agents") }),
  z.object({ action: z.literal("list_roles") }),
  z.object({ action: z.literal("get_agent"), agentId: z.string() }),
  z.object({
    action: z.literal("spawn_agent"),
    name: z.string().trim().min(1).max(80),
    role: z.string().optional(),
    provider: z.enum(AGENT_KINDS).optional(),
    model: z.string().optional(),
    effort: z.enum(EFFORTS).optional(),
    task: z.string().trim().min(1),
  }),
  z.object({ action: z.literal("message_agent"), agentId: z.string(), text: z.string().trim().min(1) }),
  z.object({
    action: z.literal("ask_human"),
    question: z.string().trim().min(1),
    options: z.array(z.string().trim().min(1)).max(6).default([]),
  }),
  z.object({ action: z.literal("set_status"), status: z.string().trim().max(120) }),
  z.object({ action: z.literal("list_teams") }),
  z.object({
    action: z.literal("assign_to_team"),
    teamId: z.string().trim().min(1),
    name: z.string().trim().min(1).max(80),
    task: z.string().trim().min(1),
    folder: optionalFolderSchema,
  }),
  z.object({ action: z.literal("add_team_note"), text: z.string().trim().min(1) }),
  z.object({ action: z.literal("add_link"), label: z.string().trim().min(1).max(40), url: z.url({ protocol: /^https?$/ }) }),
]);

function fail(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

/**
 * ### POST
 *
 * Operations an agent performs through its mothership MCP server
 * (`scripts/control-mcp.mjs`). The bearer token identifies the calling agent,
 * so an agent can only act as itself.
 *
 * @returns The action's result as JSON; 401 for an unknown token, 400 for an
 *   invalid request, 403 for a team tool the caller may not use (see
 *   `teamToolRefusal`), 404 for an unknown team, 409 when a safety limit
 *   refuses it, a team takes no work, or a provider isn't set up.
 */
export async function POST(request: Request): Promise<Response> {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const runtime = getRuntime();
  const self = runtime.agentIdForToken(token);
  if (self === undefined) return fail("Unknown agent token", 401);

  const input = await parseBody(request, actionSchema);
  if (input instanceof Response) return input;

  try {
    switch (input.action) {
      case "list_agents":
        return Response.json({ you: self, agents: runtime.summaries() });
      case "list_roles": {
        const [roles, readiness] = await Promise.all([loadRoles(), checkProviders()]);
        return Response.json(rolesForAgents(roles, readiness));
      }
      case "get_agent": {
        const summary = runtime.summary(input.agentId);
        return summary === undefined ? fail(`Unknown agent ${input.agentId}`, 404) : Response.json(summary);
      }
      case "spawn_agent": {
        const role = input.role === undefined ? undefined : (await loadRoles()).find((r) => r.name === input.role);
        if (input.role !== undefined && role === undefined) return fail(`Unknown role ${input.role}; call list_roles`, 400);
        const provider = input.provider ?? role?.provider ?? "claude";
        // A backend without a login or key would fail its first turn; refuse now so the caller picks another.
        const refusal = providerRefusal(provider, await checkProviders());
        if (refusal !== undefined) return fail(refusal, 409);
        const agent = await runtime.spawn(
          self,
          {
            name: input.name,
            role: role?.name,
            provider,
            model: input.model ?? role?.model,
            effort: input.effort ?? role?.effort,
            mcp: role?.mcp,
            worktree: role?.worktree ?? false,
          },
          input.task,
        );
        return Response.json({ agentId: agent.id, name: agent.name, provider: agent.provider });
      }
      case "message_agent": {
        const message = runtime.messageFromAgent(self, input.agentId, input.text);
        return Response.json({ messageId: message.id, queued: true });
      }
      case "ask_human": {
        const question = runtime.askHuman(self, input.question, input.options);
        return Response.json({ questionId: question.id, status: question.status });
      }
      case "set_status":
        runtime.updateProfile(self, { statusNote: input.status });
        return Response.json({ ok: true });
      case "add_link":
        runtime.updateProfile(self, { addLink: { label: input.label, url: input.url } });
        return Response.json({ ok: true });
      case "list_teams":
      case "assign_to_team":
      case "add_team_note": {
        const caller = runtime.get(self);
        if (caller === undefined) return fail("Unknown agent token", 401);
        const refusal = teamToolRefusal(input.action, caller);
        if (refusal !== undefined) return fail(refusal, 403);
        const teams = getTeams();
        if (input.action === "list_teams") {
          const { agents, questions } = runtime.snapshot();
          const waiting = new Set(questions.filter((question) => question.status === "open").map((question) => question.agentId));
          return Response.json({ teams: teamListing(await teams.list(), agents, waiting) });
        }
        if (input.action === "add_team_note") {
          // `teamToolRefusal` let only a team's lead through, so it has a team id.
          const team = await teams.addNote(caller.teamId ?? "", input.text);
          return Response.json({ ok: true, team: team.name, notes: team.notes.length });
        }
        const team = await teams.get(input.teamId);
        if (team === undefined) return fail(`Unknown team ${input.teamId}; call list_teams`, 404);
        // A backend without a login or key would fail the lead's first turn; refuse now, as spawn_agent does.
        const unready = providerRefusal(team.lead.provider, await checkProviders());
        if (unready !== undefined) return fail(unready, 409);
        // A worktree needs a git repository; a team that works across projects may be given a folder that is not one.
        const inRepo = (await runtime.repoFor(input.folder ?? team.folder)) !== undefined;
        const lead = await teams.assign(team.id, { name: input.name, task: input.task, folder: input.folder, worktree: team.worktree && inRepo }, self);
        return Response.json({ agentId: lead.id, name: lead.name, team: team.name, folder: lead.workingDirectory });
      }
    }
  } catch (error) {
    // Safety limits are 409 for the agent to adjust to; anything else (e.g. an unknown recipient) is its mistake.
    // A refusal from teams (paused, archived, a full note list) keeps its status too.
    if (error instanceof RuntimeLimitError || error instanceof HttpError) return errorResponse(error);
    return fail(errorMessage(error), 400);
  }
}
