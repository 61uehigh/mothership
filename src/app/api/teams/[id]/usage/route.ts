import { getRuntime } from "@/composition/server";
import { teamSessions, teamUsage } from "@/features/teams/model/teamWork";
import { teamIdSchema } from "@/features/teams/server/TeamStore";

/**
 * ### GET
 *
 * What the team's sessions have used (`TeamUsage`): the last few days, ever,
 * and each piece of work. A team with no sessions answers zeros.
 *
 * @returns `TeamUsage`; 400 for something that is not a team id.
 */
export async function GET(_request: Request, context: RouteContext<"/api/teams/[id]/usage">): Promise<Response> {
  const id = teamIdSchema.safeParse((await context.params).id);
  if (!id.success) return Response.json({ error: "Not a team id" }, { status: 400 });
  const runtime = getRuntime();
  const { agents } = runtime.snapshot();
  const records = runtime.turnUsage(teamSessions(id.data, agents).map((agent) => agent.id));
  return Response.json(teamUsage(id.data, agents, records, Date.now()));
}
