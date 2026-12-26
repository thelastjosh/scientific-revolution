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

type AuthContextValue = {
  user: PublicUser | null;
  loading: boolean;
  /** False when we could not reach the server to ask who is here, so `user` may be wrong. */
  known: boolean;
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [known, setKnown] = useState(false);

  const queryClient = useQueryClient();
  const [pageOwner] = useState(createPageOwner);
  const [startingFresh, setStartingFresh] = useState(false);
  const startingFreshRef = useRef(false);
  /** Lets this site's other tabs know. It doesn't say who: they ask the server. */
  const tabsRef = useRef<BroadcastChannel | null>(null);

  const startFresh = useCallback(() => {
    if (startingFreshRef.current) return;
    startingFreshRef.current = true;
    // Take the page down now, and load it again once whoever called us has moved to where they're going.
    setStartingFresh(true);
    setTimeout(() => window.location.reload());
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    const settle = pageOwner.ask();
    try {
      const me = await fetchMe();
      const settled = settle(me);
      if (settled === "start fresh") return startFresh();
      if (settled === "too late") return;
      setUser(me);
      setKnown(true);
    } catch {
      // We couldn't find out, unless they signed in here in the meantime.
      if (settle(null) === "too late") return;
      setUser(null);
      setKnown(false);
    } finally {
      setLoading(false);
    }
  }, [pageOwner, startFresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Asks again in the background. If we can't find out, everything stays as it is. */
  const checkWhoIsHere = useCallback(async () => {
    const settle = pageOwner.ask();
    let me: PublicUser | null;
    try {
      me = await fetchMe();
    } catch {
      return;
    }
    const settled = settle(me);
    if (settled === "start fresh") return startFresh();
    // The same person keeps the same object, so nothing on the page moves. `known` stays as it was:
    // the chat takes it as a sign that it has already looked for a saved copy.
    if (settled === "carry on") setUser((user) => (user && me && user.id === me.id ? user : me));
  }, [pageOwner, startFresh]);

  // They may have signed in or out in another tab, or been signed out while they were away.
  useEffect(() => {
    const check = () => void checkWhoIsHere();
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
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", checkIfBroughtBack);
    document.addEventListener("visibilitychange", checkIfVisible);
    const stopQueries = queryClient.getQueryCache().subscribe(checkAfterError);
    const stopMutations = queryClient.getMutationCache().subscribe(checkAfterError);
    const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("sr_auth");
    tabsRef.current = tabs;
    tabs?.addEventListener("message", (e) => {
      if (e.data === "signed out") clearSavedInterviews();
      check();
    });
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", checkIfBroughtBack);
      document.removeEventListener("visibilitychange", checkIfVisible);
      stopQueries();
      stopMutations();
      tabsRef.current = null;
      tabs?.close();
    };
  }, [checkWhoIsHere, queryClient]);

  const signedIn = useCallback(
    (u: PublicUser) => {
      claimSavedInterviews(u.id);
      tabsRef.current?.postMessage("signed in");
      if (pageOwner.changed(u) === "start fresh") return startFresh();
      setUser(u);
      setKnown(true);
      setLoading(false);
    },
    [pageOwner, startFresh],
  );

  const login = useCallback(
    async (email: string, password: string, inviteToken?: string | null) => {
      signedIn((await apiLogin(email, password, inviteToken)).user);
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
      signedIn((await apiRegister(payload)).user);
    },
    [signedIn],
  );

  const logout = useCallback(async () => {
    await apiLogout();
    clearSavedInterviews();
    tabsRef.current?.postMessage("signed out");
    pageOwner.changed(null);
    startFresh();
  }, [pageOwner, startFresh]);

  const value = useMemo(
    () => ({
      user,
      loading,
      known,
      refresh,
      login,
      register,
      logout,
    }),
    [user, loading, known, refresh, login, register, logout],
  );

  return (
    <AuthContext.Provider value={value}>{startingFresh ? null : children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
