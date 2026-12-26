import type { FellowshipPerson } from "@shared/fellowship-pilot";
import { csvCell } from "./csv";

/** New columns go at the end, so a spreadsheet made from an earlier file still lines up. */
export function fellowshipCsv(people: FellowshipPerson[], origin: string): string {
  return [
    ["name", "email", "joined_utc", "bio", "profile_url", "introduced_by_ai_agent"],
    ...people.map((p) => [
      p.name, p.email, p.joinedAt, p.bio, `${origin}/node/${p.userId}`, p.introducedByAgent ? "yes" : "no",
    ]),
  ]
    .map((row) => row.map(csvCell).join(","))
    .join("\n");
}
