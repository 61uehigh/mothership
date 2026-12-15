import { errorResponse } from "@/app/api/_lib/http";
import { getSecretary } from "@/composition/server";

/**
 * ### POST
 *
 * The secretary session, made now when there is none yet (see
 * `SecretaryService.ensure`). Opening the secretary calls this; the session
 * itself arrives with the other sessions' live updates.
 *
 * @returns The secretary (`Agent`); 400 when its session cannot be made.
 */
export async function POST(): Promise<Response> {
  try {
    return Response.json(await getSecretary().ensure());
  } catch (error) {
    return errorResponse(error, 400);
  }
}
