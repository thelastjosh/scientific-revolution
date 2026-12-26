import { useLayoutEffect } from "react";
import { Redirect, Route, Switch } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Analytics } from "@vercel/analytics/react";
import NotFound from "@/pages/not-found";
import Home from "@/pages/home";
import Profile from "@/pages/profile";
import Fellowship from "@/pages/fellowship";
import Login from "@/pages/login";
import Register from "@/pages/register";
import { UiExperimentsProvider } from "@/features/experiments/ui-experiments-context";
import { AuthProvider, useAuth } from "@/features/auth/auth-context";
import { RequireAuth } from "@/features/auth/RequireAuth";
import { SignedOutOnly } from "@/features/auth/SignedOutOnly";
import { lazyPage } from "@/lib/lazy-page";
import { PageChange } from "@/lib/page-change";
import { usePageTitle } from "@/lib/page-titles";

// The first conversation and signing in come with the first download. Everything else is fetched
// when someone opens it.
const Dashboard = lazyPage(() => import("@/pages/dashboard"));
const PublicProfile = lazyPage(() => import("@/pages/public-profile"));
const Admin = lazyPage(() => import("@/pages/admin"));
const MatchOffer = lazyPage(() => import("@/pages/match-offer"));
const FellowshipReview = lazyPage(() => import("@/pages/fellowship-review"));
const Agents = lazyPage(() => import("@/pages/agents"));

function DashboardRoute() {
  // Fetch the page while we check who is signed in, instead of afterwards.
  Dashboard.preload();
  return (
    <RequireAuth>
      <Dashboard />
    </RequireAuth>
  );
}

function AdminRoute() {
  return (
    <RequireAuth>
      <Admin />
    </RequireAuth>
  );
}

function FellowshipReviewRoute() {
  return (
    <RequireAuth>
      <FellowshipReview />
    </RequireAuth>
  );
}

/**
 * Names the browser tab after the page. It sits outside the pages, so the name is right while one is
 * still on its way, and there is only ever one: pages don't add a <title> of their own.
 */
function PageTitle() {
  const page = usePageTitle();
  const { askToSignIn } = useAuth();
  const title = askToSignIn ? "Sign in again" : page;

  useLayoutEffect(() => {
    document.title = `${title} · Sourceful`;
  }, [title]);

  return null;
}

function Router() {
  return (
    <Switch>
      <Route path="/"><Home /></Route>
      <Route path="/login"><SignedOutOnly><Login /></SignedOutOnly></Route>
      <Route path="/register"><SignedOutOnly><Register /></SignedOutOnly></Route>
      <Route path="/dashboard" component={DashboardRoute} />
      {/* A page we no longer have. Old links to it open the dashboard. */}
      <Route path="/dossier"><Redirect to="/dashboard" replace /></Route>
      <Route path="/profile" component={Profile} />
      <Route path="/node/:id" component={PublicProfile} />
      <Route path="/match/offer/:token" component={MatchOffer} />
      <Route path="/publicai/policy-fellowship" component={Fellowship} />
      <Route path="/publicai/policy-fellowship/review" component={FellowshipReviewRoute} />
      <Route path="/agents" component={Agents} />
      <Route path="/admin" component={AdminRoute} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <UiExperimentsProvider>
        <AuthProvider>
          <TooltipProvider delayDuration={100}>
            <Toaster />
            <PageTitle />
            <PageChange>
              <Router />
            </PageChange>
            <Analytics />
          </TooltipProvider>
        </AuthProvider>
      </UiExperimentsProvider>
    </QueryClientProvider>
  );
}

export default App;
