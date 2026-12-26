/**
 * Keeps an interview through a page reload, in this browser tab only.
 *
 * It lives in sessionStorage, so nothing extra reaches the server and closing
 * the tab forgets it. A copy belongs to one invite and, once someone has
 * signed in, to one account: it waits for them if they are signed out, and is
 * forgotten when someone else signs in.
 */
import { z } from "zod";
import { linkDerivedProfileSchema } from "@shared/link-profile";
import { addressRemover, newestLink, withoutAddressIn, withoutLink } from "./link-cards";
import {
  cvAddition,
  isSameCv,
  linkAddition,
  profileAdditionSchema,
  withoutAddition,
  type ProfileAddition,
} from "./profile-additions";

const PREFIX = "sr_interview:";
const KEEP_FOR_MS = 24 * 60 * 60 * 1000;

const messageSchema = z.object({
  id: z.string(),
  role: z.enum(["assistant", "user"]),
  text: z.string(),
  richOnboarding: z.boolean().optional(),
  whatIsSrOriginsBlock: z.boolean().optional(),
  authCardMode: z.enum(["login", "register"]).optional(),
  postAuthActions: z.boolean().optional(),
  inlineProfilePreview: z.boolean().optional(),
  about: z
    .object({ text: z.string(), edited: z.boolean().optional(), answer: z.enum(["yes", "no"]).optional() })
    .optional(),
  link: linkDerivedProfileSchema.optional(),
  linkSaved: z.boolean().optional(),
  /** Only in copies saved before each card kept its own link: they all show `linkProfile`. */
  linkProfileResult: z.boolean().optional(),
  authRegisterNamePrefill: z
    .object({ firstName: z.string(), lastName: z.string(), from: z.string().optional() })
    .optional(),
});

const interviewSchema = z.object({
  /** Null while nobody is signed in. */
  userId: z.string().nullable(),
  /** The hero line this person saw, so the interviewer's context stays the same. */
  openingLine: z.string(),
  messages: z.array(messageSchema),
  draft: z.string(),
  /** The newest link's. */
  linkProfile: linkDerivedProfileSchema.nullable(),
  cv: z
    .object({ fileName: z.string().nullable(), summary: z.string(), preview: z.string().nullable() })
    .nullable(),
  /** What they added or said yes to that isn't on their profile yet. */
  waiting: z.array(profileAdditionSchema),
});

const recordSchema = interviewSchema.extend({
  savedAt: z.number(),
  /** Missing from copies saved before December 26, 2026. */
  waiting: interviewSchema.shape.waiting.optional(),
});

export type SavedInterview = z.infer<typeof interviewSchema>;

type Turn = { role: "assistant" | "user"; content: string };

/** Null when the browser blocks storage. The chat works without it. */
function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function keyFor(inviteToken: string | null, userId: string | null | undefined): string {
  return PREFIX + (inviteToken ?? "") + (userId ? `@${userId}` : "");
}

export function saveInterview(
  inviteToken: string | null,
  interview: SavedInterview,
  storage = tabStorage(),
  now = Date.now(),
): void {
  const key = keyFor(inviteToken, interview.userId);
  try {
    // From here on it's theirs, so the copy from before they signed in is done with.
    if (interview.userId) storage?.removeItem(keyFor(inviteToken, null));
    if (interview.messages.length === 0 && !interview.draft.trim()) {
      storage?.removeItem(key);
      return;
    }
    storage?.setItem(key, JSON.stringify({ ...interview, savedAt: now }));
  } catch {
    /* storage is full or blocked */
  }
}

/** `userId` is null when nobody is signed in, and undefined when we couldn't find out. */
export function loadInterview(
  inviteToken: string | null,
  userId: string | null | undefined,
  storage = tabStorage(),
  now = Date.now(),
): SavedInterview | null {
  // Started before signing in: still theirs. Started in an account: only that account's.
  return (
    read(keyFor(inviteToken, null), userId, storage, now) ??
    (userId ? read(keyFor(inviteToken, userId), userId, storage, now) : null)
  );
}

function read(
  key: string,
  userId: string | null | undefined,
  storage: Storage | null,
  now: number,
): SavedInterview | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const parsed = recordSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || now - parsed.data.savedAt > KEEP_FOR_MS) {
      storage?.removeItem(key);
      return null;
    }
    if (parsed.data.userId !== null && parsed.data.userId !== userId) return null;
    const { savedAt: _savedAt, ...interview } = parsed.data;
    const { linkProfile, cv } = interview;
    const waiting = interview.waiting ?? [
      ...(linkProfile ? [linkAddition(linkProfile, null)] : []),
      ...(cv ? [cvAddition(cv.fileName, cv.summary, null)] : []),
    ];
    return putUnansweredBack({ ...interview, messages: withOwnLinks(interview), waiting });
  } catch {
    return null;
  }
}

/** Gives each card in an older copy the link it shows. */
function withOwnLinks({ messages, linkProfile }: Pick<SavedInterview, "messages" | "linkProfile">) {
  return messages.map(({ linkProfileResult, ...m }) =>
    linkProfileResult && linkProfile ? { ...m, link: linkProfile } : m,
  );
}

/** Interviews from before signing in belong to the account from here on. Other accounts' are forgotten. */
export function claimSavedInterviews(userId: string, storage = tabStorage()): void {
  for (const key of savedKeys(storage)) {
    try {
      const parsed = recordSchema.safeParse(JSON.parse(storage?.getItem(key) ?? ""));
      if (parsed.success && parsed.data.userId === userId) continue;
      if (parsed.success && parsed.data.userId === null) {
        storage?.setItem(`${key}@${userId}`, JSON.stringify({ ...parsed.data, userId }));
      }
    } catch {
      /* unreadable, or no room to write */
    }
    try {
      storage?.removeItem(key);
    } catch {
      /* storage is blocked */
    }
  }
}

/** It's on their profile now. Goes straight to the saved copy, because the chat may have closed since. */
export function forgetWaiting(addition: ProfileAddition, storage = tabStorage()): void {
  changeSaved(storage, (saved) => ({
    ...saved,
    waiting: saved.waiting && withoutAddition(saved.waiting, addition),
  }));
}

/** They don't want it. Takes it out of every interview in this tab, with all we read from it. */
export function forgetAddition(
  addition: ProfileAddition,
  saveFailed: boolean,
  storage = tabStorage(),
): void {
  changeSaved(storage, (saved) => {
    const before = withOwnLinks(saved);
    const messages = withoutLink(before, addition, saveFailed);
    const withoutIt = addressRemover(before, addition);
    return {
      ...saved,
      messages,
      draft: withoutIt(saved.draft),
      linkProfile: newestLink(messages),
      cv: saved.cv && isSameCv(saved.cv.summary, addition) ? null : saved.cv,
      waiting: saved.waiting && withoutAddressIn(withoutAddition(saved.waiting, addition), withoutIt),
    };
  });
}

type SavedRecord = z.infer<typeof recordSchema>;

function changeSaved(storage: Storage | null, change: (saved: SavedRecord) => SavedRecord): void {
  for (const key of savedKeys(storage)) {
    try {
      const parsed = recordSchema.safeParse(JSON.parse(storage?.getItem(key) ?? ""));
      if (parsed.success) storage?.setItem(key, JSON.stringify(change(parsed.data)));
    } catch {
      /* unreadable, or storage is blocked */
    }
  }
}

/** Forgets every interview in this tab: on logout, or when someone starts over. */
export function clearSavedInterviews(storage = tabStorage()): void {
  try {
    for (const key of savedKeys(storage)) storage?.removeItem(key);
  } catch {
    /* storage is blocked */
  }
}

function savedKeys(storage: Storage | null): string[] {
  try {
    if (!storage) return [];
    return Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(
      (key): key is string => key !== null && key.startsWith(PREFIX),
    );
  } catch {
    return [];
  }
}

/** A message the reload cut off before its answer goes back in the box, ready to send again. */
function putUnansweredBack(interview: SavedInterview): SavedInterview {
  const last = interview.messages[interview.messages.length - 1];
  if (last?.role !== "user") return interview;
  return {
    ...interview,
    messages: interview.messages.slice(0, -1),
    draft: [last.text, interview.draft].filter((t) => t.trim()).join("\n"),
  };
}

/** True when the saved chat picks up from this emailed interview, so it is the fuller copy. */
export function continuesInterview(saved: SavedInterview, emailed: Turn[]): boolean {
  return emailed.every((turn, i) => {
    const m = saved.messages[i];
    return m?.role === turn.role && m.text === turn.content;
  });
}
