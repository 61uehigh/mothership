import { connection } from "next/server";
import { errorResponse, parseBody } from "@/app/api/_lib/http";
import { optionalFolderSchema } from "@/app/api/_lib/folderSchema";
import { getTeams, mcpConfig } from "@/composition/server";
import { newTeamSchema, type TeamsView } from "@/features/teams/model/Team";

/**
 * ### GET
 *
 * @returns {@link TeamsView}: every team, archived ones included, and the MCP
 *   servers a team can be limited to; 409 when `teams.json` can't be read.
 */
export async function GET(): Promise<Response> {
  await connection();
  try {
    // A broken MCP config must not hide the teams; the editor then offers only what a team already lists.
    const [teams, mcp] = await Promise.all([getTeams().list(), mcpConfig().catch(() => undefined)]);
    const mcpServers = mcp === undefined ? [] : [...new Set([...mcp.servers.map((server) => server.name), ...mcp.claudeConnectors.keys()])].sort();
    const view: TeamsView = { teams, mcpServers };
    return Response.json(view);
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * ### POST
 *
 * Creates a team (`NewTeam`); its folder, when it has one, must exist.
 *
 * @returns The new `Team`, 201.
 */
export async function POST(request: Request): Promise<Response> {
  const body = await parseBody(request, newTeamSchema.extend({ folder: optionalFolderSchema }));
  if (body instanceof Response) return body;
  try {
    return Response.json(await getTeams().create(body), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
