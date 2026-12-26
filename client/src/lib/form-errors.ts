/**
 * What to tell someone when a form can't be saved: which field, and what to do about it.
 *
 * When a form doesn't pass its check, the server answers with a list of fields, `{ formErrors,
 * fieldErrors }`, in the words of the library that checks them. Everything else it says is one
 * sentence. No React in here, so plain node tests can go through it.
 */

type Field = {
  /** How it is called on the page, at the start of a sentence. */
  name: string;
  /** What to say when all we know is that it isn't right. */
  check: string;
  /** For the fields where the server says "Too long" without saying how long. */
  most?: number;
};

const FIELDS: Record<string, Field> = {
  firstName: { name: "First name", check: "Check your first name.", most: 50 },
  lastName: { name: "Last name", check: "Check your last name.", most: 50 },
  email: { name: "Email", check: "Check your email address." },
  password: { name: "Password", check: "Check your password." },
  bio: { name: "Bio", check: "Check your bio." },
  profileMarkdown: { name: "profile.md", check: "Check profile.md." },
  relationshipMarkdown: { name: "relationship.md", check: "Check relationship.md." },
  skillMarkdown: { name: "skill.md", check: "Check skill.md." },
  title: { name: "Title", check: "Check the title." },
  description: { name: "Description", check: "Check the description." },
  deliveryChannels: { name: "Notify email", check: "Check the notify email address." },
  organizationId: { name: "Organization", check: "Check the organization." },
  rawSourceDoc: { name: "The document", check: "Check the document." },
  content: { name: "Your message", check: "Check your message." },
};

const NO_CONNECTION = "We couldn't reach Sourceful. Check your connection, then try again.";
const TOO_MUCH = "That's more text than we can take at once. Shorten it, then try again.";
const TOO_OFTEN = "That's a lot of tries in a short time. Wait a few minutes, then try again.";
const NOT_FROM_HERE = "Sourceful didn't let that through. Changing what you typed won't help, so keep a copy of it and try again later.";
/** For a page with something typed on it, so it doesn't send anyone away from their words. */
export const SIGNED_OUT =
  "You've been signed out, so that didn't go through. Keep this page open, sign in again in another tab, then try again here.";

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function aboutField(field: Field, problem: string): string {
  const { name, check, most = null } = field;
  const [, atLeast] = /^String must contain at least (\d+) character/.exec(problem) ?? [];
  const [, atMost] = /^String must contain at most (\d+) character/.exec(problem) ?? [];
  if (problem === "Required" || atLeast === "1") return `${name} can't be empty.`;
  if (atLeast) return `${name} is too short. Use at least ${atLeast} characters.`;
  const limit = atMost ? Number(atMost) : problem === "Too long" ? most : null;
  if (limit) return `${name} is too long. Keep it to ${limit.toLocaleString("en-US")} characters or fewer.`;
  if (problem === "Invalid name") return `${name} can't be only numbers.`;
  return check;
}

function aboutFields(message: Record<string, unknown>): string | null {
  if (!isObject(message.fieldErrors)) return null;
  const sentences = Object.entries(message.fieldErrors).flatMap(([key, problems]) => {
    const field = Object.hasOwn(FIELDS, key) ? FIELDS[key] : undefined;
    const problem: unknown = Array.isArray(problems) ? problems[0] : undefined;
    return field && typeof problem === "string" ? [aboutField(field, problem)] : [];
  });
  return sentences.join(" ") || null;
}

/** Words written for a person, and not a code, a number, a page of HTML or a note about our setup. */
function isPlain(message: string, status: number): boolean {
  if (!/^[A-Z].*\s/.test(message) || /[<>{}[\]]/.test(message)) return false;
  // When something breaks on our side, the sentences written for people end like one.
  return status < 500 || (/[.!?]$/.test(message) && !/database/i.test(message));
}

/** `data` is the answer's JSON, whatever it turned out to be. `otherwise` is for when it says nothing we can pass on. */
export function whatWentWrong(status: number, data: unknown, otherwise: string): string {
  const message = isObject(data) ? data.message : null;
  if (typeof message === "string" && isPlain(message, status)) return message;
  if (status === 413) return TOO_MUCH;
  if (status === 429) return TOO_OFTEN;
  const fields = isObject(message) ? aboutFields(message) : null;
  if (fields) return fields;
  // Our server gives a reason with these, so this came from something in front of it.
  return status === 403 || status === 404 ? NOT_FROM_HERE : otherwise;
}

/** The answer to a request, or a plain sentence when there was none. */
export async function reached(request: Promise<Response>): Promise<Response> {
  try {
    return await request;
  } catch {
    throw new Error(NO_CONNECTION);
  }
}
