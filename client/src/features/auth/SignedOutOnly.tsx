import type { ReactNode } from "react";
import { Redirect } from "wouter";
import { useHistoryState } from "wouter/use-browser-location";
import { useAuth } from "@/features/auth/auth-context";
import { returnPath } from "@/features/auth/return-to";

/**
 * Goes around signing in and signing up. As soon as someone is signed in, they go on to the page
 * that sent them here. It takes the place of this one, so the back button doesn't return to a form
 * they are done with.
 */
export function SignedOutOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const state: unknown = useHistoryState();

  if (user) return <Redirect to={returnPath(state)} replace />;
  return <>{children}</>;
}
