import { readFile } from "node:fs/promises";
import { z } from "zod";
import { teamSchema, type Team } from "@/features/teams/model/Team";
import { isMissingFile } from "@/lib/errors";
import { toJsonFile, writeFileAtomic, writeQueueFor } from "@/platform/files";
import { HttpError } from "@/platform/http/HttpError";

/**
 * ### TeamStore
 *
 * Your teams, kept in one JSON file. Writes go one at a time and replace the
 * file whole, so a crash never leaves half a list.
 */
export class TeamStore {
  readonly #file: string;
  #teams: Array<Team> | undefined;
  /** Entries in the file that do not parse (a hand edit, a newer version's fields), written back unchanged with every save. */
  #unparsed: Array<unknown> = [];

  /** @param file - Absolute path of the JSON file, e.g. `dataPath(".mothership", "teams.json")`. */
  constructor(file: string) {
    this.#file = file;
  }

  /**
   * @throws HttpError 409 `teams-file-unreadable` when the file exists but cannot be read, or `teams-file-invalid` when it is not a JSON list (a hand edit gone wrong, for you to fix); nothing is cached, so the next call tries again.
   */
  async #load(): Promise<Array<Team>> {
    if (this.#teams === undefined) {
      let text: string;
      try {
        text = await readFile(this.#file, "utf8");
      } catch (error) {
        if (!isMissingFile(error)) {
          throw new HttpError(`Could not read the teams at ${this.#file}`, 409, "teams-file-unreadable", { cause: error, params: { file: this.#file } });
        }
        text = "[]";
      }
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch (error) {
        throw new HttpError(`The teams file at ${this.#file} is not valid JSON; fix or move it to start again`, 409, "teams-file-invalid", { cause: error, params: { file: this.#file } });
      }
      if (!Array.isArray(raw)) throw new HttpError(`The teams file at ${this.#file} is not a list; fix or move it to start again`, 409, "teams-file-invalid", { params: { file: this.#file } });
      const teams: Array<Team> = [];
      const unparsed: Array<unknown> = [];
      for (const entry of raw) {
        const parsed = teamSchema.safeParse(entry);
        if (parsed.success) teams.push(parsed.data);
        else unparsed.push(entry);
      }
      this.#teams = teams;
      this.#unparsed = unparsed;
    }
    return this.#teams;
  }

  /**
   * Reads, changes, and saves the list as one step, so two overlapping
   * changes cannot drop each other. `change` returns `undefined` for the
   * list when nothing changed.
   */
  #change<R>(change: (teams: Array<Team>) => { teams: Array<Team> | undefined; result: R }): Promise<R> {
    return writeQueueFor(this.#file)(async () => {
      const { teams, result } = change(await this.#load());
      if (teams !== undefined) {
        this.#teams = teams;
        await writeFileAtomic(this.#file, toJsonFile([...teams, ...this.#unparsed]));
      }
      return result;
    });
  }

  /**
   * ### list
   *
   * @returns Every team, archived ones included, oldest first.
   */
  async list(): Promise<Array<Team>> {
    return this.#change((teams) => ({ teams: undefined, result: [...teams].sort((a, b) => a.createdAt - b.createdAt) }));
  }

  /**
   * ### get
   *
   * @returns The team, or `undefined` when there is none with this id.
   */
  async get(id: string): Promise<Team | undefined> {
    return (await this.list()).find((team) => team.id === id);
  }

  /**
   * ### add
   *
   * @param team - A new team; its id must be unused.
   */
  add(team: Team): Promise<Team> {
    return this.#change((teams) => ({ teams: [...teams, team], result: team }));
  }

  /**
   * ### update
   *
   * Replaces one team with what `change` makes of it, as one step with the read.
   *
   * @returns The changed team.
   * @throws HttpError 404 `team-not-found` when there is no such team.
   */
  update(id: string, change: (team: Team) => Team): Promise<Team> {
    return this.#change((teams) => {
      const current = teams.find((team) => team.id === id);
      if (current === undefined) throw new HttpError("No such team", 404, "team-not-found");
      const next = change(current);
      return { teams: teams.map((team) => (team.id === id ? next : team)), result: next };
    });
  }
}

/**
 * ### teamIdSchema
 *
 * Checks that an id from a URL looks like one the store made.
 */
export const teamIdSchema = z.uuid({ error: "Not a team id" });
