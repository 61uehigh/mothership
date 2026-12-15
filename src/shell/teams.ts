"use client";

import { useEffect } from "react";
import type { TeamsView } from "@/features/teams/model/Team";
import { type ApiResult, type Fetched, useJson } from "@/ui/useJson";

/**
 * ### TEAMS_CHANGED_EVENT
 *
 * Window event sent after any change to a team, so everything on the page
 * that lists teams (Settings, the Teams section, the New session dialog) reloads.
 */
export const TEAMS_CHANGED_EVENT = "mothership:teams-changed";

/**
 * ### afterTeamChange
 *
 * Waits for a request that changes a team, then tells open lists to reload.
 */
export async function afterTeamChange<T>(request: Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  const outcome = await request;
  window.dispatchEvent(new Event(TEAMS_CHANGED_EVENT));
  return outcome;
}

/**
 * ### useTeams
 *
 * Your teams (archived ones included) and the MCP servers a team can be
 * limited to, kept current across every component that shows them.
 */
export function useTeams(): Fetched<TeamsView> {
  const fetched = useJson<TeamsView>("/api/teams", { keepPrevious: true });
  const { reload } = fetched;
  useEffect(() => {
    window.addEventListener(TEAMS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(TEAMS_CHANGED_EVENT, reload);
  }, [reload]);
  return fetched;
}
