import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  fetchMe,
  login as apiLogin,
  logout as apiLogout,
  register as apiRegister,
  type PublicUser,
} from "@/lib/auth-api";
import { claimSavedInterviews, clearSavedInterviews } from "@/features/onboarding/saved-interview";
import { MoreAccess } from "./MoreAccess";
import { asksToSignIn, createPageOwner, opensByLink } from "./page-owner";
import { SignInAgain } from "./SignInAgain";
import { toast } from "@/hooks/use-toast";

function sayWhyNoInvite(notice?: string) {
  if (notice) toast({ title: "Your invite wasn't added", description: notice, duration: 20_000 });
}

type AuthContextValue = {
  user: PublicUser | null;
  loading: boolean;
  /** False when we could not reach the server to ask who is here, so `user` may be wrong. */
  known: boolean;
  /**
   * Their session ended, and the page is hidden until someone signs in, unless it's an offer they can
   * answer without that. `user` is still them.
   */
  away: boolean;
  /** The page is hidden, and asks them to sign in again. */
  askToSignIn: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string, inviteToken?: string | null, toldWhoReads?: boolean) => Promise<void>;
  register: (payload: {
    email: string;
    firstName: string;
    lastName: string;
    password: string;
    inviteToken?: string | null;
    toldWhoReads?: boolean;
  }) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

/** Holds back what a page does after signing in, when the page is about to start fresh. */
const never = () => new Promise<never>(() => {});

/** Where someone else starts: this page, or the home page if this is an offer, which opens by its link. */
const startForSomeoneElse = () => (opensByLink(window.location.pathname) ? "/" : undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [known, setKnown] = useState(false);
  const queryClient = useQueryClient();
  const [pageOwner] = useState(createPageOwner);
  const [away, setAway] = useState(false);
  const [path] = useLocation();
  /** They've been elsewhere since, so whoever is on this page now may be someone else. */
  const [comingBack, setComingBack] = useState(false);
  const askToSignIn = away && asksToSignIn(path, comingBack);
  /** The role that opened more while this page was open. */
  const [newRole, setNewRole] = useState<string | null>(null);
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
    (me: PublicUser | null, opensMore: boolean) => {
      if (me) claimSavedInterviews(me.id);
      // The same person keeps the same object, so nothing on the page moves.
      setUser((user) => (user && me && user.id === me.id ? user : me));
      setKnown(true);
      setAway(false);
      setComingBack(false);
      if (me && opensMore) setNewRole(me.role);
    },
    [],
  );

  /** Throws when we can't find out. Then everything stays as it is. */
  const checkWhoIsHere = useCallback(async () => {
    const settle = pageOwner.ask();
    const me = await fetchMe();
    const settled = settle(me);
    const owner = pageOwner.current();
    const samePerson = owner !== "unknown" && owner?.id === me?.id;
    if (settled === "start fresh") startFresh(samePerson ? undefined : startForSomeoneElse());
    else if (settled === "session ended") setAway(true);
    else if (settled !== "too late") settleIn(me, settled === "more access");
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
      if (startingFreshRef.current) return window.location.reload();
      setComingBack(true);
      check();
    };
    const checkAfterError = (event: { type: string; action?: { type: string } }) => {
      if (event.type === "updated" && event.action?.type === "error") check();
    };
    const hear = (e: MessageEvent<string | null>) => {
      const news = pageOwner.heard(e.data);
      if (news === "ask") check();
      if (news !== "start fresh") return;
      if (e.data === null) clearSavedInterviews();
      startFresh(startForSomeoneElse());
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

  // Once a page has asked for the sign-in, going back to an offer doesn't get around it.
  useLayoutEffect(() => {
    if (askToSignIn) setComingBack(true);
  }, [askToSignIn]);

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
      claimSavedInterviews(u.id);
      tabsRef.current?.postMessage(u.id);
      const settled = pageOwner.signedIn(u);
      if (settled === "start fresh") return startFresh(startAt);
      settleIn(u, settled === "more access");
      setLoading(false);
    },
    [pageOwner, settleIn, startFresh],
  );

  const login = useCallback(
    async (email: string, password: string, inviteToken?: string | null, toldWhoReads?: boolean) => {
      await findOutFirst();
      const { user: u, inviteNotice } = await apiLogin(email, password, inviteToken, toldWhoReads);
      signedIn(u);
      sayWhyNoInvite(inviteNotice);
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
      const { user: u, inviteNotice } = await apiRegister(payload);
      signedIn(u);
      sayWhyNoInvite(inviteNotice);
      if (startingFreshRef.current) await never();
    },
    [findOutFirst, signedIn],
  );

  const logout = useCallback(async () => {
    await apiLogout();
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
      askToSignIn,
      refresh,
      login,
      register,
      logout,
    }),
    [user, loading, known, away, askToSignIn, refresh, login, register, logout],
  );

  return (
    <AuthContext.Provider value={value}>
      {newRole && !away && !startingFresh ? (
        <MoreAccess role={newRole} onOpen={startFresh} onClose={() => setNewRole(null)} />
      ) : null}
      {startingFresh ? null : children}
      {askToSignIn && !startingFresh ? (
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
