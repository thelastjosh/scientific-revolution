import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  fetchMe,
  login as apiLogin,
  logout as apiLogout,
  register as apiRegister,
  type PublicUser,
} from "@/lib/auth-api";
import { claimSavedInterviews, clearSavedInterviews } from "@/features/onboarding/saved-interview";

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

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const me = await fetchMe();
      setUser(me);
      setKnown(true);
    } catch {
      setUser(null);
      setKnown(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string, inviteToken?: string | null) => {
    const { user: u } = await apiLogin(email, password, inviteToken);
    claimSavedInterviews(u.id);
    setUser(u);
    setKnown(true);
  }, []);

  const register = useCallback(
    async (payload: {
      email: string;
      firstName: string;
      lastName: string;
      password: string;
    }) => {
      const { user: u } = await apiRegister(payload);
      claimSavedInterviews(u.id);
      setUser(u);
      setKnown(true);
    },
    [],
  );

  const logout = useCallback(async () => {
    await apiLogout();
    clearSavedInterviews();
    setUser(null);
    setKnown(true);
  }, []);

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
    <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
