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
import { toast } from "@/hooks/use-toast";

function sayWhyNoInvite(notice?: string) {
  if (notice) toast({ title: "Your invite wasn't added", description: notice, duration: 20_000 });
}

type AuthContextValue = {
  user: PublicUser | null;
  loading: boolean;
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

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const me = await fetchMe();
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string, inviteToken?: string | null) => {
    const { user: u, inviteNotice } = await apiLogin(email, password, inviteToken);
    setUser(u);
    sayWhyNoInvite(inviteNotice);
  }, []);

  const register = useCallback(
    async (payload: {
      email: string;
      firstName: string;
      lastName: string;
      password: string;
    }) => {
      const { user: u, inviteNotice } = await apiRegister(payload);
      setUser(u);
      sayWhyNoInvite(inviteNotice);
    },
    [],
  );

  const logout = useCallback(async () => {
    await apiLogout();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      refresh,
      login,
      register,
      logout,
    }),
    [user, loading, refresh, login, register, logout],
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
