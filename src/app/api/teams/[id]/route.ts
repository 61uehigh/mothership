import { errorResponse, parseBody } from "@/app/api/_lib/http";
import { folderSchema } from "@/app/api/_lib/folderSchema";
import { getTeams } from "@/composition/server";
import { teamChangeSchema } from "@/features/teams/model/Team";
import { teamIdSchema } from "@/features/teams/server/TeamStore";

/**
 * ### PATCH
 *
 * Changes a team's settings or notes, pauses it, or archives or restores it (`TeamChange`).
 *
 * @returns The changed `Team`; 404 when it does not exist.
 */
export async function PATCH(request: Request, context: RouteContext<"/api/teams/[id]">): Promise<Response> {
  const id = teamIdSchema.safeParse((await context.params).id);
  if (!id.success) return Response.json({ error: "Not a team id" }, { status: 400 });
  // Left out: the folder stays. Empty or `null`: the team has no folder of its own from now on.
  const folder = folderSchema.nullable().optional().transform((dir) => (dir === "" ? null : dir));
  const body = await parseBody(request, teamChangeSchema.extend({ folder }));
  if (body instanceof Response) return body;
  try {
    return Response.json(await getTeams().update(id.data, body));
  } catch (error) {
    return errorResponse(error);
  }
}
