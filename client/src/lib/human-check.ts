import {
  HUMAN_CHECK_REQUIRED_CODE,
  solveHumanCheck,
  type HumanCheckChallenge,
} from "@shared/human-check";

export type HumanCheckState = "idle" | "checking" | "passed" | "failed";

const PASSED_KEY = "sr_hc_passed_at";
/** A little under the server's 12-hour pass, so we re-check before it lapses. */
const PASSED_FOR_MS = 11 * 60 * 60 * 1000;

let inflight: Promise<boolean> | null = null;
const listeners = new Set<(s: HumanCheckState) => void>();
let state: HumanCheckState = recentlyPassed() ? "passed" : "idle";

function recentlyPassed(): boolean {
  try {
    const at = Number(sessionStorage.getItem(PASSED_KEY) ?? 0);
    return at > 0 && Date.now() - at < PASSED_FOR_MS;
  } catch {
    return false;
  }
}

function setState(next: HumanCheckState) {
  state = next;
  listeners.forEach((l) => l(next));
}

export function getHumanCheckState(): HumanCheckState {
  return state;
}

export function subscribeHumanCheck(l: (s: HumanCheckState) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

async function runCheck(): Promise<boolean> {
  setState("checking");
  try {
    const r = await fetch("/api/human-check/challenge", { cache: "no-store", credentials: "include" });
    if (!r.ok) throw new Error(`challenge ${r.status}`);
    const challenge = (await r.json()) as HumanCheckChallenge & { enabled?: boolean };
    if (challenge.enabled === false) {
      setState("passed");
      return true;
    }
    const payload = await solveHumanCheck(challenge);
    if (!payload) throw new Error("could not solve");
    const v = await fetch("/api/human-check", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload }),
    });
    if (!v.ok) throw new Error(`verify ${v.status}`);
    try {
      sessionStorage.setItem(PASSED_KEY, String(Date.now()));
    } catch {
      /* private mode: fine, the cookie still works */
    }
    setState("passed");
    return true;
  } catch (e) {
    console.warn("[human-check]", (e as Error).message);
    setState("failed");
    return false;
  }
}

/** Solves the check once per visit (shared by everything that needs it). */
export function ensureHumanCheck(force = false): Promise<boolean> {
  if (!force && state === "passed" && recentlyPassed()) return Promise.resolve(true);
  if (!inflight) {
    inflight = runCheck().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

function clearPassed() {
  try {
    sessionStorage.removeItem(PASSED_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * fetch() for routes that need the check: solves it first if needed, and if
 * the server says the pass has lapsed, solves again and retries once.
 */
export async function humanCheckedFetch(input: string, init: RequestInit): Promise<Response> {
  await ensureHumanCheck();
  const res = await fetch(input, { credentials: "include", ...init });
  if (res.status !== 403) return res;
  const data = (await res.clone().json().catch(() => ({}))) as { code?: string };
  if (data.code !== HUMAN_CHECK_REQUIRED_CODE) return res;
  clearPassed();
  await ensureHumanCheck(true);
  return fetch(input, { credentials: "include", ...init });
}
