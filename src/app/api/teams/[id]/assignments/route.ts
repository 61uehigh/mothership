import { errorResponse, parseBody } from "@/app/api/_lib/http";
import { optionalFolderSchema } from "@/app/api/_lib/folderSchema";
import { getTeams } from "@/composition/server";
import { teamWorkSchema } from "@/features/teams/model/Team";
import { teamIdSchema } from "@/features/teams/server/TeamStore";

/**
 * ### POST
 *
 * Gives the team a piece of work (`TeamWork`): a new lead session made from
 * the team's settings, whose first turn starts with the task.
 *
 * @returns The lead session (`Agent`), 201; 404 for an unknown team; 409 when
 *   the team is paused or archived; 400 for an invalid body, a missing
 *   folder, or a worktree asked for outside a git repository.
 */
export async function POST(request: Request, context: RouteContext<"/api/teams/[id]/assignments">): Promise<Response> {
  const id = teamIdSchema.safeParse((await context.params).id);
  if (!id.success) return Response.json({ error: "Not a team id" }, { status: 400 });
  const body = await parseBody(request, teamWorkSchema.extend({ folder: optionalFolderSchema }));
  if (body instanceof Response) return body;
  try {
    return Response.json(await getTeams().assign(id.data, body), { status: 201 });
  } catch (error) {
    return errorResponse(error, 400);
  }
}
