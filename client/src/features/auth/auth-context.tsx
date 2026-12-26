import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  fetchMe,
  login as apiLogin,
  logout as apiLogout,
  register as apiRegister,
  type PublicUser,
} from "@/lib/auth-api";
import { claimSavedInterviews, clearSavedInterviews } from "@/features/onboarding/saved-interview";
import { createPageOwner } from "./page-owner";
import { SignInAgain } from "./SignInAgain";

type AuthContextValue = {
  user: PublicUser | null;
  loading: boolean;
  /** False when we could not reach the server to ask who is here, so `user` may be wrong. */
  known: boolean;
  /** Their session ended, and the page is hidden until someone signs in. `user` is still them. */
  away: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string, inviteToken?: string | null) => Promise<void>;
  register: (payload: {
    email: string;
    firstName: string;
    lastName: string;
    password: string;
    inviteToken?: string | null;
  }) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const LAST_HERE = "sr_last_here";

/** The account that was signed in last in this browser. Gone once they sign out. */
function readLastHere(): string | null {
  try {
    return window.localStorage.getItem(LAST_HERE);
  } catch {
    return null;
  }
}

function writeLastHere(id: string | null) {
  try {
    if (id) window.localStorage.setItem(LAST_HERE, id);
    else window.localStorage.removeItem(LAST_HERE);
  } catch {
    /* storage is full or blocked */
  }
}

/** Holds back what a page does after signing in, when the page is about to start fresh. */
const never = () => new Promise<never>(() => {});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [known, setKnown] = useState(false);
  const queryClient = useQueryClient();
  const [pageOwner] = useState(() => createPageOwner(readLastHere()));
  const [away, setAway] = useState(false);
  const [startingFresh, setStartingFresh] = useState(false);
  const startingFreshRef = useRef(false);
  /** Lets this site's other tabs know who signed in: an account's ID, or null after signing out. */
  const tabsRef = useRef<BroadcastChannel | null>(null);

  const startFresh = useCallback((to?: string) => {
    if (startingFreshRef.current) return;
    startingFreshRef.current = true;
    // Take the page down now, and load it again once whoever called us has moved to where they're going.
    setStartingFresh(true);
    setTimeout(() => (to ? window.location.replace(to) : window.location.reload()));
  }, []);

  const settleIn = useCallback(
    (me: PublicUser | null) => {
      writeLastHere(me?.id ?? null);
      if (me) claimSavedInterviews(me.id);
      // The same person keeps the same object, so nothing on the page moves.
      setUser((user) => (user && me && user.id === me.id ? user : me));
      setKnown(true);
      setAway(false);
    },
    [],
  );

  /** Throws when we can't find out. Then everything stays as it is. */
  const checkWhoIsHere = useCallback(async () => {
    const settle = pageOwner.ask();
    const me = await fetchMe().catch((e: unknown) => {
      pageOwner.noAnswer();
      throw e;
    });
    const settled = settle(me);
    if (settled === "start fresh") startFresh();
    else if (settled === "session ended") setAway(true);
    else if (settled === "carry on") settleIn(me);
  }, [pageOwner, settleIn, startFresh]);

  const refresh = useCallback(async () => {
    // Once we know, asking again is no reason to take the page away.
    if (pageOwner.current() === "unknown") setLoading(true);
    try {
      await checkWhoIsHere();
    } catch {
      /* `known` stays false if we never found out, and we keep trying below */
    } finally {
      setLoading(false);
    }
  }, [checkWhoIsHere, pageOwner]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Couldn't find out who is here: keep asking, less and less often.
  useEffect(() => {
    if (known || loading) return;
    let timer: ReturnType<typeof setTimeout>;
    const askIn = (ms: number) => {
      timer = setTimeout(() => {
        checkWhoIsHere().catch(() => askIn(Math.min(ms * 2, 60_000)));
      }, ms);
    };
    askIn(2_000);
    return () => clearTimeout(timer);
  }, [known, loading, checkWhoIsHere]);

  // They may have signed in or out in another tab, or been signed out while they were away.
  useEffect(() => {
    const check = () => void checkWhoIsHere().catch(() => {});
    const checkIfVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    const checkIfBroughtBack = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      // The back button can bring back a page as it was left, in the middle of starting fresh.
      if (startingFreshRef.current) window.location.reload();
      else check();
    };
    const checkAfterError = (event: { type: string; action?: { type: string } }) => {
      if (event.type === "updated" && event.action?.type === "error") check();
    };
    const hear = (e: MessageEvent<string | null>) => {
      const news = pageOwner.heard(e.data);
      if (news === "ask") check();
      if (news !== "start fresh") return;
      if (e.data === null) clearSavedInterviews();
      startFresh();
    };
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", checkIfBroughtBack);
    document.addEventListener("visibilitychange", checkIfVisible);
    const stopQueries = queryClient.getQueryCache().subscribe(checkAfterError);
    const stopMutations = queryClient.getMutationCache().subscribe(checkAfterError);
    const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("sr_auth");
    tabsRef.current = tabs;
    tabs?.addEventListener("message", hear);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", checkIfBroughtBack);
      document.removeEventListener("visibilitychange", checkIfVisible);
      stopQueries();
      stopMutations();
      tabsRef.current = null;
      tabs?.close();
    };
  }, [checkWhoIsHere, pageOwner, queryClient, startFresh]);

  // Back again: anything that failed to load in between gets another try.
  const wasAway = useRef(false);
  useEffect(() => {
    if (wasAway.current && !away) {
      void queryClient.refetchQueries({ type: "active", predicate: (q) => q.state.status === "error" });
    }
    wasAway.current = away;
  }, [away, queryClient]);

  /**
   * Signing in takes over from whoever was here, so find out first if we don't know yet. If we can't,
   * they can try again in a moment, and nothing on the page is lost.
   */
  const findOutFirst = useCallback(async () => {
    if (pageOwner.current() !== "unknown") return;
    const settle = pageOwner.ask();
    settle(await fetchMe());
    queryClient.removeQueries({ type: "inactive" });
  }, [pageOwner, queryClient]);

  const signedIn = useCallback(
    (u: PublicUser, startAt?: string) => {
      writeLastHere(u.id);
      claimSavedInterviews(u.id);
      tabsRef.current?.postMessage(u.id);
      if (pageOwner.signedIn(u) === "start fresh") return startFresh(startAt);
      settleIn(u);
      setLoading(false);
    },
    [pageOwner, settleIn, startFresh],
  );

  const login = useCallback(
    async (email: string, password: string, inviteToken?: string | null) => {
      await findOutFirst();
      signedIn((await apiLogin(email, password, inviteToken)).user);
      if (startingFreshRef.current) await never();
    },
    [findOutFirst, signedIn],
  );

  const signInAgain = useCallback(
    async (email: string, password: string) => {
      signedIn((await apiLogin(email, password)).user, "/dashboard");
    },
    [signedIn],
  );

  const register = useCallback(
    async (payload: {
      email: string;
      firstName: string;
      lastName: string;
      password: string;
    }) => {
      await findOutFirst();
      signedIn((await apiRegister(payload)).user);
      if (startingFreshRef.current) await never();
    },
    [findOutFirst, signedIn],
  );

  const logout = useCallback(async () => {
    await apiLogout();
    writeLastHere(null);
    clearSavedInterviews();
    tabsRef.current?.postMessage(null);
    startFresh();
  }, [startFresh]);

  const value = useMemo(
    () => ({
      user,
      loading,
      known,
      away,
      refresh,
      login,
      register,
      logout,
    }),
    [user, loading, known, away, refresh, login, register, logout],
  );

  return (
    <AuthContext.Provider value={value}>
      {startingFresh ? null : children}
      {away && !startingFresh ? (
        <SignInAgain onSignIn={signInAgain} onLeave={() => startFresh("/")} />
      ) : null}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
