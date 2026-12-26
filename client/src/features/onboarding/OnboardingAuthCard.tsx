import { useId, useState, type FormEvent } from "react";
import { AuthError } from "@/features/auth/AuthError";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import type { OnboardingBootstrap } from "@/lib/onboarding-api";

type OnboardingAuthCardProps = {
  mode?: "login" | "register";
  inviteProfile: OnboardingBootstrap["inviteProfile"];
  /** Only when we know that the invite works. Otherwise its address may be of no use to them. */
  inviteEmailFixed: boolean;
  /** A name we read from a link. When it goes, so does what we filled in, but not what they typed. */
  registerNamePrefill?: { firstName: string; lastName: string } | null;
  /** `toldWhoReads`: this form showed the invite's `whoWillRead`. */
  onLogin: (email: string, password: string, inviteToken: string | null, toldWhoReads: boolean) => Promise<void>;
  onRegister: (payload: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
    inviteToken?: string | null;
    toldWhoReads: boolean;
  }) => Promise<void>;
};

export function OnboardingAuthCard({
  mode = "register",
  inviteProfile,
  inviteEmailFixed,
  registerNamePrefill = null,
  onLogin,
  onRegister,
}: OnboardingAuthCardProps) {
  const whoWillRead = inviteProfile?.whoWillRead;
  // The chat can hold several of these cards at once, so ids must differ per card.
  const formId = useId();
  const [tab, setTab] = useState<"login" | "register">(mode);
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [loginEmail, setLoginEmail] = useState(inviteProfile?.email ?? "");
  const [loginPassword, setLoginPassword] = useState("");

  const [invitedAs] = useState(inviteProfile?.firstName ?? "");
  /** Null until they type in it. */
  const [typedFirstName, setTypedFirstName] = useState<string | null>(null);
  const [typedLastName, setTypedLastName] = useState<string | null>(null);
  const firstName = typedFirstName ?? registerNamePrefill?.firstName ?? invitedAs;
  const lastName = typedLastName ?? registerNamePrefill?.lastName ?? "";
  const [registerEmail, setRegisterEmail] = useState(inviteProfile?.email ?? "");
  const [registerPassword, setRegisterPassword] = useState("");

  // Never on another address, or on nothing, as when this card was opened before the invite came in.
  const isInviteEmailLocked =
    inviteEmailFixed && Boolean(inviteProfile?.email?.trim()) && registerEmail === inviteProfile?.email;

  function changeTab(next: string) {
    setTab(next as "login" | "register");
    // It was about the other form.
    setSubmitError(null);
  }

  async function submitLogin(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setPending(true);
    try {
      await onLogin(loginEmail, loginPassword, inviteProfile?.token ?? null, Boolean(whoWillRead));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setPending(false);
    }
  }

  async function submitRegister(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setPending(true);
    try {
      await onRegister({
        firstName,
        lastName,
        email: registerEmail,
        password: registerPassword,
        inviteToken: inviteProfile?.token ?? null,
        toldWhoReads: Boolean(whoWillRead),
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Account creation failed",
      );
    } finally {
      setPending(false);
    }
  }

  const inviteDescription = inviteProfile?.description?.trim();
  const inviteNotes = inviteProfile?.researchSummary?.trim();

  return (
    <div className="border border-border bg-card/40 p-4 space-y-4">
      <p className="text-xs uppercase tracking-widest text-muted-foreground">
        Account access
      </p>
      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList className="grid h-auto min-h-9 w-full grid-cols-[repeat(auto-fit,minmax(min(8.75rem,100%),1fr))]">
          <TabsTrigger value="login" className="whitespace-normal px-2">Login</TabsTrigger>
          <TabsTrigger value="register" className="whitespace-normal px-2">Create account</TabsTrigger>
        </TabsList>
        <TabsContent value="login" className="pt-3">
          <form className="space-y-3" onSubmit={submitLogin}>
            <div className="space-y-1.5">
              <Label htmlFor={`${formId}-login-email`}>Email</Label>
              <Input
                id={`${formId}-login-email`}
                name="email"
                autoComplete="email"
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${formId}-login-password`}>Password</Label>
              <Input
                id={`${formId}-login-password`}
                name="password"
                autoComplete="current-password"
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                required
              />
            </div>
            {whoWillRead ? <p id={`${formId}-login-readers`} className="text-xs">{whoWillRead}</p> : null}
            <Button
              type="submit"
              disabled={pending}
              aria-describedby={whoWillRead ? `${formId}-login-readers` : undefined}
              className="h-auto min-h-9 w-full whitespace-normal px-2"
            >
              {pending ? "Signing in..." : "Sign in"}
            </Button>
          </form>
        </TabsContent>
        <TabsContent value="register" className="pt-3 space-y-4">
          <form className="space-y-3" onSubmit={submitRegister}>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`${formId}-first-name`}>First name</Label>
                <Input
                  id={`${formId}-first-name`}
                  name="firstName"
                  autoComplete="given-name"
                  value={firstName}
                  onChange={(e) => setTypedFirstName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${formId}-last-name`}>Last name</Label>
                <Input
                  id={`${formId}-last-name`}
                  name="lastName"
                  autoComplete="family-name"
                  value={lastName}
                  onChange={(e) => setTypedLastName(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${formId}-register-email`}>Email</Label>
              <Input
                id={`${formId}-register-email`}
                name="email"
                autoComplete="email"
                type="email"
                value={registerEmail}
                onChange={(e) => setRegisterEmail(e.target.value)}
                readOnly={isInviteEmailLocked}
                aria-describedby={
                  isInviteEmailLocked ? `${formId}-register-email-note` : undefined
                }
                required
              />
              {isInviteEmailLocked ? (
                <p
                  id={`${formId}-register-email-note`}
                  className="text-xs text-muted-foreground"
                >
                  Your invitation is for this address, so it stays as it is.
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${formId}-register-password`}>Password</Label>
              <Input
                id={`${formId}-register-password`}
                name="password"
                autoComplete="new-password"
                type="password"
                minLength={8}
                value={registerPassword}
                onChange={(e) => setRegisterPassword(e.target.value)}
                required
              />
            </div>
            {whoWillRead ? <p id={`${formId}-register-readers`} className="text-xs">{whoWillRead}</p> : null}
            <Button
              type="submit"
              disabled={pending}
              aria-describedby={whoWillRead ? `${formId}-register-readers` : undefined}
              className="h-auto min-h-9 w-full whitespace-normal px-2"
            >
              {pending ? "Creating..." : "Create account"}
            </Button>
          </form>
          {inviteDescription || inviteNotes ? (
            <div className="rounded border border-border bg-background/60 p-3 space-y-2 text-xs">
              <p className="uppercase tracking-widest text-muted-foreground">
                What came with your invitation
              </p>
              {inviteDescription ? (
                <p className="whitespace-pre-line break-words">{inviteDescription}</p>
              ) : null}
              {inviteNotes ? (
                <div className="space-y-1">
                  <p className="text-muted-foreground">Notes about you</p>
                  <p className="whitespace-pre-line break-words">{inviteNotes}</p>
                </div>
              ) : null}
            </div>
          ) : null}
        </TabsContent>
      </Tabs>
      <AuthError
        message={submitError}
        className="text-xs font-normal rounded-none border-destructive/40 px-2 py-1.5"
      />
    </div>
  );
}
