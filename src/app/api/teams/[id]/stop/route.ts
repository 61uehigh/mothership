import { getRuntime } from "@/composition/server";
import { teamSessions } from "@/features/teams/model/teamWork";
import { teamIdSchema } from "@/features/teams/server/TeamStore";

/**
 * ### POST
 *
 * Stops every running turn of the team's sessions, leads and sub-agents, as
 * one halt (`AgentRuntime.stopAll`): none of them is started again by
 * another's report. Their queued messages wait for your next message, as
 * after stopping one session. It does not pause the team.
 *
 * @returns `{ stopped }`: how many turns were running; 400 for something that is not a team id.
 */
export async function POST(_request: Request, context: RouteContext<"/api/teams/[id]/stop">): Promise<Response> {
  const id = teamIdSchema.safeParse((await context.params).id);
  if (!id.success) return Response.json({ error: "Not a team id" }, { status: 400 });
  const runtime = getRuntime();
  const sessions = teamSessions(id.data, runtime.snapshot().agents);
  return Response.json({ stopped: runtime.stopAll(sessions.map((agent) => agent.id)) });
}
