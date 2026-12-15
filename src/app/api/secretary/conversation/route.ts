import { errorResponse } from "@/app/api/_lib/http";
import { getSecretary } from "@/composition/server";

/**
 * ### POST
 *
 * Starts the secretary's conversation afresh with your current settings
 * (see `SecretaryService.newConversation`): the history stays, and its next
 * turn begins from the briefing and its notes file.
 *
 * @returns The secretary (`Agent`); 409 (`session-running`) while its turn is running.
 */
export async function POST(): Promise<Response> {
  try {
    return Response.json(await getSecretary().newConversation());
  } catch (error) {
    return errorResponse(error, 400);
  }
}
