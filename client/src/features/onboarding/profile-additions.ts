/**
 * Puts a link or a CV on someone's profile without touching what they wrote.
 *
 * New text goes below theirs, under its own heading. We read the profile right
 * before each save, and if we can't read it, we don't write anything.
 */
import { z } from "zod";
import type { LinkDerivedProfile } from "@shared/link-profile";
import { saveProfileDraft } from "@/lib/dashboard-api";
import { reached, SIGNED_OUT, whatWentWrong } from "@/lib/form-errors";

export const profileAdditionSchema = z.object({
  kind: z.enum(["link", "cv"]),
  /** The page's address, or the file's name. */
  source: z.string(),
  summary: z.string(),
  /** The account it was added in. Null when nobody was signed in: then we ask before it goes on a profile. */
  addedBy: z.string().nullable(),
});

export type ProfileAddition = z.infer<typeof profileAdditionSchema>;

/** The same limits PUT /api/profile/me has. */
const MAX_PROFILE = 50_000;
const MAX_BIO = 6_000;

const profileSchema = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  bio: z.string().nullable(),
  profileMarkdown: z.string().nullable(),
});

type CurrentProfile = z.infer<typeof profileSchema>;

/** Postgres can't keep a null character, and cutting a text short can leave half an emoji at the end. */
function storable(text: string): string {
  return text.replace(/\0/g, "").replace(/[\uD800-\uDBFF]$/, "").trim();
}

export function linkAddition(profile: LinkDerivedProfile, addedBy: string | null): ProfileAddition {
  return { kind: "link", source: profile.sourceUrl, summary: storable(profile.summary), addedBy };
}

export function cvAddition(
  fileName: string | null,
  summary: string,
  addedBy: string | null,
): ProfileAddition {
  return { kind: "cv", source: fileName ?? "cv", summary: storable(summary), addedBy };
}

/** The same page, or a CV that says the same. A page's summary can come out differently each time. */
function sameAddition(a: ProfileAddition, b: ProfileAddition): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind === "link" ? a.source === b.source : a.summary === b.summary;
}

export function isSameCv(summary: string, addition: ProfileAddition): boolean {
  return sameAddition(cvAddition(null, summary, null), addition);
}

/** Adds to the list of what is waiting to be saved. A newer copy takes the place of the same thing. */
export function withAddition(waiting: ProfileAddition[], addition: ProfileAddition): ProfileAddition[] {
  return [...withoutAddition(waiting, addition), addition];
}

export function withoutAddition(waiting: ProfileAddition[], addition: ProfileAddition): ProfileAddition[] {
  return waiting.filter((other) => !sameAddition(other, addition));
}

function toMarkdown({ kind, source, summary }: ProfileAddition): string {
  const heading =
    kind === "link" ? `## Link-Derived Profile\nSource: ${source}` : `## CV Import\nSource file: ${source}`;
  return summary ? `${heading}\n\n${summary}` : heading;
}

/** Looks for the line we would add, so it still counts if they moved it or wrote around it. */
function alreadyThere(profile: string, addition: ProfileAddition): boolean {
  const line = addition.kind === "link" ? `Source: ${addition.source}` : addition.summary;
  return profile.split("\n").some((l) => l.trim() === line);
}

/** What to save, or null when it is on the profile already. */
export function mergeAddition(
  current: CurrentProfile,
  addition: ProfileAddition,
): { bio?: string; profileMarkdown: string } | null {
  let own = current.profileMarkdown ?? "";
  if (alreadyThere(own, addition)) return null;
  const hasBio = Boolean(current.bio?.trim());
  if (!own.trim()) {
    // Until someone has a profile text, the dashboard shows one made from their bio. Keep that on top:
    // the dashboard's next save copies the profile text over the bio.
    own = hasBio
      ? `# Profile: ${current.firstName} ${current.lastName}\n\n## Summary\n${current.bio}`
      : "";
  }
  const profileMarkdown = own ? `${own}\n\n${toMarkdown(addition)}` : toMarkdown(addition);
  if (profileMarkdown.length > MAX_PROFILE) {
    throw new Error(
      `There's no room: a profile can hold ${MAX_PROFILE.toLocaleString("en-US")} characters. Shorten it on your dashboard, then try again.`,
    );
  }
  return hasBio
    ? { profileMarkdown }
    : { bio: storable(addition.summary.slice(0, MAX_BIO)), profileMarkdown };
}

export function nameOf(addition: ProfileAddition): string {
  return addition.kind === "link" ? `the link ${addition.source}` : `your CV (${addition.source})`;
}

async function readProfile(userId: string): Promise<CurrentProfile> {
  const r = await reached(fetch("/api/auth/me", { credentials: "include", cache: "no-store" }));
  if (r.status === 401) throw new Error(SIGNED_OUT);
  const data: unknown = await r.json().catch(() => null);
  // A profile with a part missing must not pass for an empty one.
  const parsed = z.object({ user: profileSchema }).safeParse(data);
  if (!r.ok || !parsed.success) {
    throw new Error(whatWentWrong(r.status, data, "We couldn't read your profile. Please try again in a moment."));
  }
  if (parsed.data.user.id !== userId) {
    throw new Error("Someone else is signed in to this browser now. Reload the page to carry on.");
  }
  return parsed.data.user;
}

let lastInThisTab: Promise<unknown> = Promise.resolve();

/** One at a time, in this tab and in this browser's other tabs, so no save works from an older copy. */
function takeTurns<T>(work: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  const run = () =>
    locks ? (locks.request("sr_profile_additions", work) as Promise<T>) : work();
  const turn = lastInThisTab.then(run, run);
  lastInThisTab = turn;
  return turn;
}

/**
 * Only for the person it belongs to, who may have been signed out since. Throws when nothing was
 * saved, or when we can't tell. Trying again never adds it twice.
 */
export function addToProfile(
  addition: ProfileAddition,
  userId: string,
): Promise<"added" | "already there"> {
  return takeTurns(async () => {
    const update = mergeAddition(await readProfile(userId), addition);
    if (!update) return "already there";
    await saveProfileDraft(update);
    return "added";
  });
}
