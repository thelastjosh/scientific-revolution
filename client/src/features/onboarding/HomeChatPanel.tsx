import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowUpCircle, Plus } from "lucide-react";
import { ChatTypingIndicator } from "./ChatTypingIndicator";
import { TypewriterText } from "./TypewriterText";
import { OnboardingAuthCard } from "./OnboardingAuthCard";
import { ProfileSummaryDrawer } from "./ProfileSummaryDrawer";
import { InlineProfilePreview } from "./InlineProfilePreview";
import { ProfilePreviewFollowUp } from "./ProfilePreviewFollowUp";
import { AboutYouCard } from "./AboutYouCard";
import { FellowshipListNote, fellowshipListText, type FellowshipListView } from "./FellowshipListNote";
import { useFellowshipList } from "./use-fellowship-list";
import {
  aboutYouIn,
  changeAboutYou,
  CONTINUE_INTERVIEW,
  ownAnswers,
  uploadedCv,
  withAboutYou,
  withReply,
  type AboutYou,
} from "./about-you";
import { shouldShowOnboardingBlock } from "./onboarding-intent";
import { inviteNotice, inviteStands, type InviteSource } from "./invite-notice";
import { CV_ACCEPT, cvFileProblem } from "@shared/cv-file";
import { FELLOWSHIP_INVITE } from "@shared/fellowship-pilot";
import { shouldShowInChatProfilePreview } from "@shared/onboarding-interview-end";
import {
  clearSavedInterviews,
  continuesInterview,
  forgetAddition,
  forgetWaiting,
  loadInterview,
  saveInterview,
} from "./saved-interview";
import {
  addToProfile,
  cvAddition,
  interviewAddition,
  isSameCv,
  linkAddition,
  nameOf,
  withAddition,
  withoutAddition,
  type ProfileAddition,
} from "./profile-additions";
import {
  addingLink,
  addressRemover,
  leftOutLine,
  newestLink,
  withoutAddressIn,
  withoutLink,
  withSavedCards,
  type NamePrefill,
} from "./link-cards";
import { WhatIsSrOriginsBlock } from "./WhatIsSrOriginsBlock";
import { useAnnouncer } from "./use-announcer";
import { toast } from "@/hooks/use-toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  HELP_ME_ONBOARD_PROMPT,
  isHomeOpeningMessageVariant,
  isUserEditProfileMessage,
  isUserSrKnowMoreMessage,
  onboardingGreetingLine,
  pickHomeOpeningMessage,
  splitDisplayNameForRegister,
  SOURCEFUL_ABOUT_TEXT,
  SOURCEFUL_KNOW_MORE_PROMPT,
  type HomeOpeningMessageVariant,
  WHAT_IS_SR_ORIGINS_REPLY_TEXT,
} from "@shared/onboarding-opening";
import { PREVIEW_TITLE_FONT_REM } from "./home-chat-font";
import { OnboardingIntro } from "./OnboardingIntro";
import { HumanCheckNote } from "./HumanCheckNote";
import { useAuth } from "@/features/auth/auth-context";
import { fetchMe, usedInvite } from "@/lib/auth-api";
import {
  applyInvite,
  extractCvFromUpload,
  fetchOnboardingBootstrap,
  graduateOnboardingToWorkspace,
  type InviteValidity,
  type OnboardingBootstrap,
  type LinkDerivedProfile,
  postOnboardingChat,
  postProfileFromLink,
  saveOnboardingContext,
} from "@/lib/onboarding-api";

export type ChatMessage = {
  id: string;
  role: "assistant" | "user";
  text: string;
  richOnboarding?: boolean;
  /** Cached Sourceful origins story (after “tell me more”) */
  whatIsSrOriginsBlock?: boolean;
  authCardMode?: "login" | "register";
  postAuthActions?: boolean;
  /** Rich card: a text about them for their profile, near the end of the interview or when they ask */
  inlineProfilePreview?: boolean;
  about?: AboutYou;
  /** Rich card: profile built from a pasted public URL (server fetch) */
  link?: LinkDerivedProfile;
  /** That link is on their profile */
  linkSaved?: boolean;
  /** When auth card is register, optional name prefill (e.g. from profile preview) */
  authRegisterNamePrefill?: NamePrefill;
};

function id() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/** What a screen reader says when this message comes in. */
function spokenText(m: ChatMessage, inviteFirstName: string | null): string {
  if (m.whatIsSrOriginsBlock) return WHAT_IS_SR_ORIGINS_REPLY_TEXT;
  if (m.richOnboarding) {
    const ways =
      "You can onboard through a few ways: add a link, upload a CV, continue the interview in chat, or skip onboarding and create an account.";
    return [onboardingGreetingLine(inviteFirstName), ways].filter(Boolean).join(" ");
  }
  if (m.authCardMode) return "Here's a form to create an account or log in.";
  if (m.postAuthActions) return "You can continue onboarding here, or continue in your workspace.";
  if (m.inlineProfilePreview) {
    if (m.about?.answer) return "The text about you is here.";
    return m.about?.text
      ? `Text about you: ${m.about.text} You can change it below, and say yes or no to it.`
      : "Here's a box to write about yourself for your profile.";
  }
  return m.text;
}

const cardId = (m: ChatMessage) => `card-${m.id}`;

type ChatTurnProps = {
  from: ChatMessage["role"];
  className: string;
  /** For a card that the keyboard can go on from. */
  card?: { id: string; name: string };
  children: ReactNode;
};

/** One message. Its place already shows who wrote it; a screen reader needs it in words. */
function ChatTurn({ from, className, card, children }: ChatTurnProps) {
  return (
    <div>
      <span className="sr-only select-none">{from === "user" ? "You said:" : "Sourceful said:"}</span>
      {card ? (
        <div
          id={card.id}
          role="group"
          aria-label={card.name}
          tabIndex={-1}
          className="focus:outline-hidden focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-4 focus-visible:ring-offset-background"
        >
          <div className={className}>{children}</div>
        </div>
      ) : (
        <div className={className}>{children}</div>
      )}
    </div>
  );
}

const ENTRY_ACTION_PROMPTS = [
  { label: HELP_ME_ONBOARD_PROMPT, value: HELP_ME_ONBOARD_PROMPT },
  { label: SOURCEFUL_KNOW_MORE_PROMPT, value: SOURCEFUL_KNOW_MORE_PROMPT },
] as const;

type HomeChatPanelProps = {
  /** Null without an invite. Empty when the link has nothing where its invite should be. */
  inviteToken?: string | null;
  inviteSource?: InviteSource;
  onUserMessage?: (messageIndex: number, text: string) => void;
  onResetHome?: () => void;
};

export function HomeChatPanel({
  inviteToken: givenInvite = null,
  inviteSource = "link",
  onUserMessage,
  onResetHome,
}: HomeChatPanelProps) {
  const [path, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { user, loading: authLoading, known: authKnown, away, refresh, login, register, logout } = useAuth();
  const userId = user?.id ?? null;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const inviteToken = givenInvite || null;
  const inviteKey = inviteToken ?? "";
  /** What the server sent for an invite; null until it answers. */
  const [bootstrapped, setBootstrapped] = useState<{
    inviteKey: string;
    interview: { role: "assistant" | "user"; content: string }[];
  } | null>(null);
  /** The invite the conversation on screen belongs to, so one is never saved under another. */
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const ready = readyFor === inviteKey;
  const forFellowship = inviteToken === FELLOWSHIP_INVITE.token;
  const fellowshipList = useFellowshipList({ asking: ready && forFellowship, userId, refresh });
  const askAboutListAgain = fellowshipList.askAgain;
  /** A question about their profile came up, and the one about the list waits for it. */
  const [listWaits, setListWaits] = useState(false);
  /** They'd rather answer the one about the list now. */
  const [listNow, setListNow] = useState(false);
  const listWordsRef = useRef<HTMLParagraphElement>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  /** The interviewer couldn't answer, so they can write their profile text without it. */
  const [replyFailed, setReplyFailed] = useState(false);
  const [draft, setDraft] = useState("");
  const [givenFirstName, setInviteFirstName] = useState<string | null>(null);
  const [givenProfile, setInviteProfile] = useState<OnboardingBootstrap["inviteProfile"]>(null);
  const [inviteValidity, setInviteValidity] = useState<InviteValidity | "unchecked">("unchecked");
  /** Whether the person signed in came in through this invite before. */
  const [inviteUse, setInviteUse] = useState<{ of: string; used: boolean | "unchecked" } | null>(null);
  const [cvSummary, setCvSummary] = useState<string | null>(null);
  const [cvManifestPreview, setCvManifestPreview] = useState<string | null>(null);
  const [cvFileName, setCvFileName] = useState<string | null>(null);
  const [cvUploadState, setCvUploadState] = useState<
    "idle" | "uploading" | "parsed" | "error"
  >("idle");
  const [cvUploadError, setCvUploadError] = useState<string | null>(null);
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);
  const linkDerivedProfile = useMemo(() => newestLink(messages), [messages]);
  const [linkProfileLoading, setLinkProfileLoading] = useState(false);
  const [graduating, setGraduating] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [entryOpeningLine, setEntryOpeningLine] = useState<HomeOpeningMessageVariant>(
    () => pickHomeOpeningMessage(),
  );
  const [previewSession, setPreviewSession] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const cvFileRef = useRef<HTMLInputElement>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  const scrollRaf = useRef<number>(0);
  /** False once they scroll up to read, until they come back down or do something new. */
  const followingRef = useRef(true);
  /** When they last used the wheel, a finger, the scroll bar or a key to scroll. */
  const scrolledByHandRef = useRef(-Infinity);
  const inConversationRef = useRef(false);
  inConversationRef.current = messages.length > 0;
  /** Messages that were already here when the page loaded: shown at once, not typed out. */
  const restoredIdsRef = useRef<Set<string>>(new Set());
  /** Who the saved copy was looked up for. */
  const restoredForRef = useRef<string | null | undefined>(undefined);
  /** Goes up when a conversation ends, so a late answer can't land in the next one. */
  const conversationRef = useRef(0);
  /** What they added or said yes to that isn't on their profile yet. */
  const [waiting, setWaiting] = useState<ProfileAddition[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveProblem, setSaveProblem] = useState<{ addition: ProfileAddition; text: string } | null>(null);
  const savingRef = useRef<Promise<void> | null>(null);
  /** One for each link they said no to, so an answer that is still on its way can't bring it back. */
  const forgottenRef = useRef<((said: string) => string)[]>([]);
  /** Read out by screen readers. The number tells two of the same line apart. */
  const [leftOut, setLeftOut] = useState({ count: 0, line: "" });
  const { announce, clear: clearAnnounced, region: announcements } = useAnnouncer();
  /** Messages a screen reader was already given. */
  const announcedIdsRef = useRef<Set<string>>(new Set());
  /** They answered a question below the chat, and its buttons are gone with the keyboard's place. */
  const answeredRef = useRef(false);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  /** The button they pressed to get a card. The keyboard goes on from the card once it's here. */
  const askedForCardRef = useRef<Element | null>(null);
  // A page can take a while to read. By then, the person may have signed in or left this page.
  const waitingRef = useRef(waiting);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  /** The account made in this conversation: what was added before it is theirs. */
  const newAccountRef = useRef<string | null>(null);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const stillReadingRef = useRef(false);
  stillReadingRef.current = linkProfileLoading || cvUploadState === "uploading";
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const changeWaiting = useCallback((next: ProfileAddition[]) => {
    waitingRef.current = next;
    setWaiting(next);
    setSaveProblem(null);
  }, []);

  /** Text that is typed out moves it a line at a time. Gliding all the while would swallow their own scrolling. */
  const scheduleScrollToBottom = useCallback((glide = false) => {
    if (scrollRaf.current) return;
    const scroll = () => {
      // Moving the chat while they scroll would undo what they do. First see where they go.
      if (performance.now() - scrolledByHandRef.current < 250) {
        scrollRaf.current = requestAnimationFrame(scroll);
        return;
      }
      scrollRaf.current = 0;
      const chat = chatRef.current;
      if (!chat || !followingRef.current) return;
      const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const behavior = glide && !lessMotion ? "smooth" : "auto";
      // Zoomed in, the page around the chat scrolls too. Before a conversation it stays at its top, where Login is.
      if (inConversationRef.current) bottomRef.current?.scrollIntoView({ behavior });
      else chat.scrollTo({ top: chat.scrollHeight, behavior });
    };
    scrollRaf.current = requestAnimationFrame(scroll);
  }, []);

  useEffect(() => {
    const last = new WeakMap<Element, { top: number; width: number; height: number }>();
    const onScroll = ({ target }: Event) => {
      const chat = chatRef.current;
      const end = bottomRef.current;
      if (!chat || !end || !(target instanceof Element) || !target.contains(end)) return;
      const { scrollTop: top, clientWidth: width, clientHeight: height } = target;
      const before = last.get(target) ?? { top: 0, width, height };
      last.set(target, { top, width, height });
      // Turning a phone wraps the text anew, and a question below the chat makes it smaller. When the
      // browser moves the chat to match, that isn't them.
      if (width !== before.width || height !== before.height) return;
      if (top < before.top) {
        // It also moves up when what's in it gets shorter, and then it's still at its end.
        if (target.scrollHeight - target.clientHeight - top > 2) followingRef.current = false;
      } else if (top > before.top) {
        const edge = Math.min(chat.getBoundingClientRect().bottom, window.innerHeight);
        if (end.getBoundingClientRect().top <= edge) followingRef.current = true;
      }
    };
    const onHand = (e: Event) => {
      if (e instanceof KeyboardEvent && !["ArrowUp", "PageUp", "Home"].includes(e.key)) return;
      scrolledByHandRef.current = performance.now();
    };
    const options = { capture: true, passive: true };
    const byHand = ["wheel", "touchmove", "pointerdown", "keydown"];
    // The page around the chat scrolls as well, and scroll events don't bubble.
    document.addEventListener("scroll", onScroll, options);
    byHand.forEach((type) => document.addEventListener(type, onHand, options));
    return () => {
      document.removeEventListener("scroll", onScroll, options);
      byHand.forEach((type) => document.removeEventListener(type, onHand, options));
    };
  }, []);

  // A question or a problem below the chat makes the chat smaller, and would cover its newest message.
  useEffect(() => {
    const chat = chatRef.current;
    if (!chat) return;
    let height = chat.clientHeight;
    const observer = new ResizeObserver(() => {
      const shrank = chat.clientHeight < height;
      height = chat.clientHeight;
      if (shrank && inConversationRef.current) scheduleScrollToBottom();
    });
    observer.observe(chat);
    return () => observer.disconnect();
  }, [scheduleScrollToBottom]);

  const resetChatToHome = useCallback(() => {
    // A page that brings its own invite starts over with it.
    if (inviteSource === "page") navigate(path, { replace: true });
    else navigate("/");
    clearSavedInterviews();
    askAboutListAgain();
    setListNow(false);
    conversationRef.current += 1;
    followingRef.current = true;
    setMessages([]);
    setDraft("");
    setChatError(null);
    setChatLoading(false);
    setLinkProfileLoading(false);
    setCvSummary(null);
    setCvManifestPreview(null);
    setCvFileName(null);
    setCvUploadState("idle");
    setCvUploadError(null);
    changeWaiting([]);
    setLeftOut({ count: 0, line: "" });
    clearAnnounced();
    answeredRef.current = false;
    newAccountRef.current = null;
    setReplyFailed(false);
    setPreviewSession((n) => n + 1);
    onResetHome?.();
  }, [navigate, path, inviteSource, onResetHome, changeWaiting, clearAnnounced, askAboutListAgain]);

  const showEntryPreview = ready && messages.length === 0;
  const navButtonClass =
    "inline-flex items-center border border-border px-3 py-1.5 text-xs uppercase tracking-wider transition-colors hover:bg-secondary/50 active:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground";

  const questionClass =
    "break-words focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground";

  useEffect(() => {
    let cancelled = false;
    conversationRef.current += 1;
    setBootstrapped(null);
    setReadyFor(null);
    setBootstrapError(null);
    setChatError(null);
    setChatLoading(false);
    setLinkProfileLoading(false);
    changeWaiting([]);
    let interview: { role: "assistant" | "user"; content: string }[] = [];
    (async () => {
      try {
        const bootstrap = await fetchOnboardingBootstrap(inviteToken);
        if (cancelled) return;
        setInviteFirstName(bootstrap.inviteFirstName);
        setInviteProfile(bootstrap.inviteProfile);
        if (bootstrap.interview?.length) {
          interview = bootstrap.interview;
        } else if (window.location.hash.startsWith("#resume=")) {
          setBootstrapError("That interview link is unavailable. You can start a new conversation here.");
        }
        setInviteValidity(bootstrap.inviteValidity ?? "unchecked");
        if (isHomeOpeningMessageVariant(bootstrap.openingMessage)) {
          setEntryOpeningLine(bootstrap.openingMessage);
        } else {
          setEntryOpeningLine(pickHomeOpeningMessage());
        }
      } catch {
        if (cancelled) return;
        if (window.location.hash.startsWith("#resume=")) {
          setBootstrapError(
            "We couldn't open your interview just now. Reload the page to try again, or start a new conversation here.",
          );
        }
        setInviteFirstName(null);
        setInviteProfile(null);
        setInviteValidity("unchecked");
      } finally {
        if (!cancelled) setBootstrapped({ inviteKey, interview });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inviteToken, inviteKey, changeWaiting]);

  // An invite that stopped working after it brought someone here is nothing to tell them about.
  const askInviteUse =
    ready && userId && inviteToken && ["expired_time", "exhausted_uses", "revoked"].includes(inviteValidity)
      ? `${userId} ${inviteToken}`
      : null;
  useEffect(() => {
    if (!askInviteUse || !inviteToken) return;
    let cancelled = false;
    usedInvite(inviteToken)
      .catch(() => "unchecked" as const)
      .then((used) => {
        if (!cancelled) setInviteUse({ of: askInviteUse, used });
      });
    return () => {
      cancelled = true;
    };
  }, [askInviteUse, inviteToken]);
  const usedByThem = () => {
    if (askInviteUse) return inviteUse?.of === askInviteUse ? inviteUse.used : "asking";
    // Until we know who is here, we can't tell if it was theirs.
    return authKnown ? false : "unchecked";
  };
  const stands = inviteStands({ validity: inviteValidity, used: usedByThem() });
  // They signed in after the page opened, so what came with their invite isn't here yet.
  const askInviteAgain = stands === "yes" && !givenProfile ? askInviteUse : null;
  useEffect(() => {
    if (!askInviteAgain || !inviteToken) return;
    let cancelled = false;
    fetchOnboardingBootstrap(inviteToken)
      .then((bootstrap) => {
        if (cancelled) return;
        setInviteFirstName(bootstrap.inviteFirstName);
        setInviteProfile(bootstrap.inviteProfile);
      })
      // They can carry on without it.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [askInviteAgain, inviteToken]);
  const inviteProfile = stands === "no" ? null : givenProfile;
  const inviteFirstName = stands === "no" ? null : givenFirstName;
  const notice =
    ready && givenInvite !== null
      ? inviteNotice({
          validity: inviteValidity,
          source: inviteSource,
          signedIn: Boolean(user),
          used: usedByThem(),
        })
      : null;
  /** The first page scrolls along as it types, which would take the note off a small screen. */
  const keepNoticeInView = notice !== null && messages.length === 0;
  useEffect(() => {
    if (!keepNoticeInView) return;
    cancelAnimationFrame(scrollRaf.current);
    scrollRaf.current = 0;
    noticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [keepNoticeInView]);
  const scrollWithEntry = keepNoticeInView ? undefined : scheduleScrollToBottom;

  // Pick up where this person left off, once we know who they are.
  useEffect(() => {
    if (authLoading || ready || bootstrapped?.inviteKey !== inviteKey) return;
    restoredForRef.current = authKnown ? userId : undefined;
    const emailed = bootstrapped.interview;
    let saved = loadInterview(inviteToken, authKnown ? userId : undefined);
    if (saved && !continuesInterview(saved, emailed)) saved = null;
    const restored: ChatMessage[] = saved
      ? saved.messages.filter((m) => !(userId && m.authCardMode))
      : emailed.map((m) => ({ id: id(), role: m.role, text: m.content }));
    if (!saved && emailed.length > 0) {
      // Whatever they told us by message isn't on a profile either.
      if (ownAnswers(restored)) restored.push(...withAboutYou<ChatMessage>([], id(), { text: "" }));
      restored.push({ id: id(), role: "assistant", text: "", authCardMode: "register" });
    }
    restoredIdsRef.current = new Set(restored.map((m) => m.id));
    followingRef.current = true;
    setMessages(restored);
    setDraft(saved?.draft ?? "");
    if (saved && isHomeOpeningMessageVariant(saved.openingLine)) {
      setEntryOpeningLine(saved.openingLine);
    }
    setCvSummary(saved?.cv?.summary ?? null);
    setCvManifestPreview(saved?.cv?.preview ?? null);
    setCvFileName(saved?.cv?.fileName ?? null);
    setCvUploadState(saved?.cv ? "parsed" : "idle");
    setCvUploadError(null);
    changeWaiting((saved?.waiting ?? []).filter((a) => a.addedBy === null || a.addedBy === userId));
    setReadyFor(inviteKey);
  }, [authLoading, ready, bootstrapped, inviteKey, inviteToken, userId, authKnown, changeWaiting]);

  useEffect(() => {
    // Until we know who is here, leave the saved copy exactly as it is.
    if (!ready || !authKnown) return;
    if (restoredForRef.current !== userId && messages.length === 0 && !draft.trim()) {
      // Someone signed in and there's nothing here yet: look again, they may have a copy waiting.
      setReadyFor(null);
      return;
    }
    restoredForRef.current = userId;
    saveInterview(inviteToken, {
      userId,
      openingLine: entryOpeningLine,
      messages,
      draft,
      linkProfile: linkDerivedProfile,
      cv:
        cvSummary === null
          ? null
          : { fileName: cvFileName, summary: cvSummary, preview: cvManifestPreview },
      waiting,
    });
  }, [
    ready,
    authKnown,
    inviteToken,
    userId,
    entryOpeningLine,
    messages,
    draft,
    linkDerivedProfile,
    cvSummary,
    cvFileName,
    cvManifestPreview,
    waiting,
  ]);

  useEffect(() => {
    if (!keepNoticeInView) scheduleScrollToBottom(true);
  }, [messages.length, chatLoading, linkProfileLoading, keepNoticeInView, scheduleScrollToBottom]);

  useEffect(() => {
    if (chatLoading) announce("Sourceful is typing…");
  }, [chatLoading, announce]);
  useEffect(() => {
    if (linkProfileLoading) announce("Reading your link…");
  }, [linkProfileLoading, announce]);
  useEffect(() => {
    if (cvUploadState === "uploading") announce("Reading your CV…");
  }, [cvUploadState, announce]);
  useEffect(() => {
    for (const m of messages) {
      if (m.role !== "assistant" || restoredIdsRef.current.has(m.id) || announcedIdsRef.current.has(m.id)) continue;
      announcedIdsRef.current.add(m.id);
      announce(spokenText(m, inviteFirstName));
    }
  }, [messages, inviteFirstName, announce]);

  useEffect(() => {
    const from = askedForCardRef.current;
    const newest = messages.at(-1);
    if (!newest) askedForCardRef.current = null;
    if (!from || !(newest?.richOnboarding || newest?.authCardMode || newest?.inlineProfilePreview)) return;
    askedForCardRef.current = null;
    const now = document.activeElement;
    // They have moved on by themselves.
    if (now && now !== document.body && now !== from) return;
    // The chat follows its newest message already.
    document.getElementById(cardId(newest))?.focus({ preventScroll: true });
  }, [messages]);

  const goOnFromMessageBox = () => {
    const box = inputRef.current;
    // On a touch screen, the message box would bring up the keyboard.
    const typeNext = box && !box.disabled && !window.matchMedia("(pointer: coarse)").matches;
    (typeNext ? box : composerRef.current)?.focus();
  };

  const addAuthCard = (
    mode: "login" | "register",
    registerNamePrefill?: NamePrefill,
  ) => {
    followingRef.current = true;
    askedForCardRef.current = document.activeElement;
    setMessages((prev) => [
      ...prev,
      {
        id: id(),
        role: "assistant",
        text: "",
        authCardMode: mode,
        authRegisterNamePrefill:
          mode === "register" ? registerNamePrefill : undefined,
      },
    ]);
  };

  const appendOnboardingIntroBlock = () => {
    setMessages((prev) => [
      ...prev,
      { id: id(), role: "assistant", text: "", richOnboarding: true },
    ]);
  };

  const appendWhatIsSrOriginsBlock = () => {
    setMessages((prev) => [
      ...prev,
      {
        id: id(),
        role: "assistant",
        text: "",
        whatIsSrOriginsBlock: true,
      },
    ]);
  };

  /**
   * Puts what is waiting on their profile, one by one. Skips what was added while signed out, until
   * they say yes. True when nothing is left waiting.
   */
  const saveWaiting = async (): Promise<boolean> => {
    const save = async () => {
      const conversation = conversationRef.current;
      const say = (text: string) => {
        if (mountedRef.current) setMessages((prev) => [...prev, { id: id(), role: "assistant", text }]);
        else toast({ title: "Your profile", description: text });
      };
      setSaving(true);
      setSaveProblem(null);
      let next: ProfileAddition | undefined;
      try {
        while ((next = waitingRef.current.find((a) => a.addedBy))) {
          const outcome = await addToProfile(next, next.addedBy!);
          // Otherwise the dashboard would open with the older profile, and save that.
          queryClient.removeQueries({ queryKey: ["dashboard"], type: "inactive" });
          void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
          forgetWaiting(next);
          if (conversation !== conversationRef.current) return;
          changeWaiting(withoutAddition(waitingRef.current, next));
          const done = next;
          setMessages((prev) => withSavedCards(prev, done));
          const name = nameOf(next);
          say(
            outcome === "added"
              ? `We've added ${name} to your profile. Everything you wrote is still there.`
              : `${name[0]!.toUpperCase()}${name.slice(1)} is already on your profile, so we left it as it is.`,
          );
        }
      } catch (e) {
        if (!next || conversation !== conversationRef.current) return;
        const name = nameOf(next);
        const text = `We couldn't add ${name} to your profile. Everything you wrote is still there. ${(e as Error).message}`;
        setSaveProblem({ addition: next, text });
        // They may have been signed out. Then the page asks them to sign in again.
        void refresh();
        if (!mountedRef.current) {
          toast({ title: `We couldn't add ${name}`, description: text, variant: "destructive" });
        }
      } finally {
        setSaving(false);
      }
    };
    // Whoever asks while we're saving waits for the same round.
    savingRef.current ??= save().finally(() => {
      savingRef.current = null;
    });
    await savingRef.current;
    return waitingRef.current.length === 0;
  };

  const addWaiting = (addition: ProfileAddition) => {
    changeWaiting(withAddition(waitingRef.current, addition));
    void saveWaiting();
  };

  /** Brings the text about them to the end of the chat, open to change. */
  const openAboutYou = () => {
    const now = aboutYouIn(messages);
    const isWaiting = waitingRef.current.some((a) => a.kind === "interview");
    if (!ready || (saving && isWaiting)) return;
    followingRef.current = true;
    if (now?.answer === "yes" && !isWaiting) {
      setMessages((prev) => [
        ...prev,
        {
          id: id(),
          role: "assistant",
          text: "The text about you is on your profile already. You can change it on your dashboard.",
        },
      ]);
      return;
    }
    askedForCardRef.current = document.activeElement;
    if (isWaiting) changeWaiting(waitingRef.current.filter((a) => a.kind !== "interview"));
    setMessages((prev) => withAboutYou(prev, id(), { ...now, text: now?.text ?? "", answer: undefined }));
  };

  const addAboutYou = () => {
    const about = aboutYouIn(messages);
    if (!about?.text.trim()) return;
    followingRef.current = true;
    const addition = interviewAddition(about.text, userIdRef.current);
    setMessages((prev) => changeAboutYou(prev, { text: addition.summary, answer: "yes" }));
    addWaiting(addition);
  };

  /** Reading it took a while, and they may have made an account in the meantime. */
  const addedBy = (whenStarted: string | null) =>
    whenStarted ?? (userIdRef.current === newAccountRef.current ? newAccountRef.current : null);

  /** Added before signing in to an account that was there already, so we ask. */
  const toAskAbout =
    ready && userId && !creatingAccount ? waiting.find((a) => a.addedBy === null) : undefined;

  const asked = saving ? undefined : (saveProblem?.addition ?? toAskAbout);
  const askedKey = asked && [Boolean(saveProblem), asked.kind, asked.source, asked.summary].join(" ");
  /** A new question comes up right where they clicked, so a second click must not answer it. */
  const [settledKey, setSettledKey] = useState<string>();
  const settled = settledKey === askedKey;
  useEffect(() => {
    if (!askedKey) return;
    const timer = setTimeout(() => setSettledKey(askedKey), 700);
    return () => {
      clearTimeout(timer);
      setSettledKey(undefined);
    };
  }, [askedKey]);
  const answerClass = `${navButtonClass} aria-disabled:opacity-50`;

  const sayYes = (addition: ProfileAddition) => {
    followingRef.current = true;
    answeredRef.current = true;
    changeWaiting(waitingRef.current.map((a) => (a === addition ? { ...a, addedBy: userId } : a)));
    void saveWaiting();
  };

  const sayNo = (addition: ProfileAddition, saveFailed = false) => {
    answeredRef.current = true;
    forgetAddition(addition, saveFailed);
    const withoutIt = addressRemover(messages, addition);
    changeWaiting(withoutAddressIn(withoutAddition(waitingRef.current, addition), withoutIt));
    if (cvSummary && isSameCv(cvSummary, addition)) {
      setCvSummary(null);
      setCvManifestPreview(null);
      setCvFileName(null);
      setCvUploadState("idle");
    }
    forgottenRef.current = [...forgottenRef.current, withoutIt];
    setMessages((prev) => withoutLink(prev, addition, saveFailed));
    setDraft(withoutIt);
    // What was said a moment ago can hold the link they want gone.
    clearAnnounced();
    setLeftOut(({ count }) => ({ count: count + 1, line: leftOutLine(addition, saveFailed) }));
  };

  // Back after signing in again: try once more what we couldn't save.
  useEffect(() => {
    if (!away) setSaveProblem(null);
  }, [away]);

  // The page was reloaded before everything was saved.
  useEffect(() => {
    if (!ready || !userId || saving || saveProblem) return;
    if (waiting.some((a) => a.addedBy)) void saveWaiting();
  });

  const stillSaving = saving || (!saveProblem && waiting.some((a) => a.addedBy));

  // One question at a time. What goes on their profile comes first, and neither answer counts for the other.
  const aboutYou = aboutYouIn(messages);
  const profileQuestion = Boolean((userId && aboutYou && !aboutYou.answer) || toAskAbout || saveProblem);
  useEffect(() => {
    if (profileQuestion) setListWaits(true);
    else if (!stillSaving) {
      setListWaits(false);
      setListNow(false);
    }
  }, [profileQuestion, stillSaving]);

  // The box says whether the reviewers can read it, and they may have joined in another tab.
  const boxOpen = Boolean(aboutYou && !aboutYou.answer);
  const checkList = fellowshipList.check;
  useEffect(() => {
    if (boxOpen && forFellowship && userIdRef.current) void checkList();
  }, [boxOpen, forFellowship, checkList]);

  const listView = ((): FellowshipListView | null => {
    if (!ready || !forFellowship) return null;
    if (!userId) return inviteProfile?.whoWillRead ? { kind: "beforehand", text: inviteProfile.whoWillRead } : null;
    if (fellowshipList.onList === true) return { kind: "on the list", saidNo: fellowshipList.declined };
    // The note about the invite says that it doesn't work, so there is nothing to join.
    if (stands === "no" || fellowshipList.onList === null) return null;
    if (fellowshipList.onList === "unchecked") return { kind: "unchecked", saidNo: fellowshipList.declined };
    if (fellowshipList.declined) return { kind: "declined" };
    return { kind: listWaits && !listNow && !fellowshipList.busy ? "later" : "question" };
  })();
  const listKind = listView?.kind;

  // The question about the list comes up by itself, and nobody who can't see it would know.
  const lastListKindRef = useRef(listKind);
  useEffect(() => {
    const before = lastListKindRef.current;
    lastListKindRef.current = listKind;
    if (listKind !== "question" || before === "question" || before === "declined") return;
    const now = document.activeElement;
    const card = messagesRef.current.find((m) => m.inlineProfilePreview);
    const inCard = card && document.getElementById(cardId(card))?.contains(now);
    // They just answered the question before it, so this one is next.
    if (before === "later" && (!now || now === document.body || inCard)) {
      listWordsRef.current?.focus();
      return;
    }
    announce(fellowshipListText({ kind: "question" }));
    if (before === "later") listWordsRef.current?.scrollIntoView({ block: "nearest" });
  }, [listKind, announce]);

  // After an answer, the keyboard goes on from the next question, or else from the message box.
  useEffect(() => {
    if (!answeredRef.current || stillSaving) return;
    answeredRef.current = false;
    // They have moved on by themselves.
    if (document.activeElement && document.activeElement !== document.body) return;
    if (questionRef.current) questionRef.current.focus();
    else if (listKind !== "later") goOnFromMessageBox();
  });

  const createAccount = async (payload: Parameters<typeof register>[0]) => {
    setCreatingAccount(true);
    followingRef.current = true;
    try {
      await register({ ...payload, inviteToken: inviteProfile?.token ?? null });
      // If we can't tell which account it is, we ask instead.
      const me = await fetchMe().catch(() => null);
      newAccountRef.current = me?.id ?? null;
      if (me) changeWaiting(waitingRef.current.map((a) => ({ ...a, addedBy: a.addedBy ?? me.id })));
      await finishAuthFlow();
    } finally {
      setCreatingAccount(false);
    }
  };

  /** What to say to someone who just signed in, and whether they're on the fellowship's list now. */
  const afterSigningIn = async (youre: string, joins: boolean) => {
    const listed = joins && (await fellowshipList.check())?.onList;
    if (listed) return { listed: true, said: `${youre}, and you're on the fellowship's list.` };
    if (!forFellowship) return { listed: false, said: `${youre}.` };
    const why =
      stands === "no"
        ? "The fellowship's invite isn't working right now, so you're not on its list. Please come back to this page later."
        : listed === false
          ? "You're not on the fellowship's list yet. You can join it at the top of this page."
          : "We couldn't check if you're on the fellowship's list. You can check again at the top of this page.";
    return { listed: false, said: `${youre}. ${why}` };
  };
  /** Only these invites put someone on the list, and they say so. */
  const joinsList = forFellowship || Boolean(inviteProfile?.whoWillRead);

  const finishAuthFlow = async () => {
    const { listed, said } = await afterSigningIn("You're in", joinsList);
    const saved = await saveWaiting();
    const about = aboutYouIn(messagesRef.current);
    const askAboutYou = !about?.answer && Boolean(about?.text.trim() || ownAnswers(messagesRef.current));
    setMessages((prev) => {
      const youreIn: ChatMessage = {
        id: id(),
        role: "assistant",
        text: !saved
          ? `${said} One thing you added isn't on your profile yet. See below.`
          : askAboutYou
            ? `${said} One thing is left: what you told us isn't on your profile yet. Would you like a text about you there?`
            : listed
              ? `${said} You can still add to your profile, here or on your dashboard.`
              : forFellowship
                ? said
                : `${said} You can safely leave. If a task fits your profile, we'll email you.`,
      };
      const next = askAboutYou
        ? withAboutYou([...prev, youreIn], id(), aboutYouIn(prev) ?? { text: "" })
        : [...prev, youreIn];
      return [...next, { id: id(), role: "assistant", text: "", postAuthActions: true }];
    });
    // It would cover the question.
    if (saved && !askAboutYou && (listed || !forFellowship)) setProfileDrawerOpen(true);
    try {
      await saveOnboardingContext({
        persona: inviteToken ? "invite_link" : "general",
        inviteToken: inviteToken ?? null,
        inviteEmail: inviteProfile?.email ?? user?.email ?? null,
        onboardingStep: "authenticated_home_chat",
        summary: null,
      });
    } catch {
      // Non-blocking in case context endpoint is unavailable.
    }
  };

  const completeLoginToDashboard = async (
    email: string,
    password: string,
    inviteTokenArg?: string | null,
  ) => {
    await login(email, password, inviteTokenArg ?? inviteProfile?.token ?? null);
    const { listed, said } = await afterSigningIn("You're signed in", joinsList);
    setLoginModalOpen(false);
    followingRef.current = true;
    if (stillReadingRef.current) {
      setMessages((prev) => [
        ...prev,
        {
          id: id(),
          role: "assistant",
          text: `${said} We're still reading what you added. After that, we'll ask if it goes on your profile.`,
        },
      ]);
      return;
    }
    // Stay here if there is something to ask or to try again.
    if (!(await saveWaiting())) return;
    const about = aboutYouIn(messagesRef.current);
    if (about?.text.trim() && !about.answer) {
      setMessages((prev) =>
        withAboutYou(
          [
            ...prev,
            {
              id: id(),
              role: "assistant",
              text: `${said} The text about you isn't on your profile yet. You can say yes or no to it here, or go to your dashboard.`,
            },
          ],
          id(),
          aboutYouIn(prev) ?? about,
        ),
      );
      return;
    }
    // They came here to apply, and that isn't done.
    if (forFellowship && !listed && stands !== "no") {
      setMessages((prev) => [...prev, { id: id(), role: "assistant", text: said }]);
      return;
    }
    if (listed) toast({ title: "You're on the fellowship's list", description: "You can still add to your profile here." });
    navigate("/dashboard");
  };

  const submitUserText = async (raw: string) => {
    const text = raw.trim();
    if (!text || !ready || chatLoading || linkProfileLoading) return;

    const userMsg: ChatMessage = { id: id(), role: "user", text };
    const userIndex = messages.length;
    const conversation = conversationRef.current;
    followingRef.current = true;
    setChatError(null);
    setReplyFailed(false);
    setDraft("");
    onUserMessage?.(userIndex, text);

    if (text === HELP_ME_ONBOARD_PROMPT) {
      setMessages((prev) => [...prev, userMsg]);
      setChatLoading(true);
      await new Promise((r) => setTimeout(r, 520));
      if (conversation !== conversationRef.current) return;
      appendOnboardingIntroBlock();
      setChatLoading(false);
      return;
    }

    if (isUserSrKnowMoreMessage(text)) {
      setMessages((prev) => [...prev, userMsg]);
      setChatLoading(true);
      await new Promise((r) => setTimeout(r, 520));
      if (conversation !== conversationRef.current) return;
      appendWhatIsSrOriginsBlock();
      setChatLoading(false);
      return;
    }

    if (isUserEditProfileMessage(text)) {
      setMessages((prev) => [...prev, userMsg]);
      openAboutYou();
      return;
    }

    const history = [...messages, userMsg];
    setMessages(history);
    const forgottenBefore = forgottenRef.current.length;
    const withoutForgotten = (said: string) =>
      forgottenRef.current.slice(forgottenBefore).reduce((text, withoutIt) => withoutIt(text), said);

    setChatLoading(true);
    try {
      const answer = await postOnboardingChat({
        // Also when it stopped working. The server leaves it out then, but still has to know that notes came with it.
        inviteToken,
        entryOpeningLine,
        messages: history.map((m) => ({
          role: m.role,
          content: m.text,
        })),
      });
      if (conversation !== conversationRef.current) return;
      const message = withoutForgotten(answer.message);
      // A newer text can take the place of the box they're in. Then the keyboard goes on from the new one.
      const card = messagesRef.current.filter((m) => m.inlineProfilePreview).at(-1);
      const focused = document.activeElement;
      if (card && document.getElementById(cardId(card))?.contains(focused)) askedForCardRef.current = focused;
      setMessages((prev) => {
        const withAssistant: ChatMessage[] = withReply(prev, message, id);
        const userOnly = withAssistant
          .filter((m) => m.role === "user")
          .map((m) => ({ text: m.text }));
        if (
          !aboutYouIn(withAssistant) &&
          shouldShowInChatProfilePreview(
            message,
            userOnly,
            HELP_ME_ONBOARD_PROMPT,
          )
        ) {
          return withAboutYou(withAssistant, id(), { text: "" });
        }
        return withAssistant;
      });
      if (shouldShowOnboardingBlock(text)) {
        appendOnboardingIntroBlock();
      }
    } catch (e) {
      if (conversation !== conversationRef.current) return;
      setChatError((e as Error).message);
      setReplyFailed(true);
      announce((e as Error).message);
      setMessages((prev) => prev.filter((m) => m.id !== userMsg.id));
      setDraft(withoutForgotten(text));
    } finally {
      if (conversation === conversationRef.current) setChatLoading(false);
    }
  };

  const whenSaved = () =>
    userIdRef.current
      ? ""
      : " Once you create an account, we'll add it to your profile. If you sign in to one you have, we'll ask you first.";

  const handleAddLink = async (url: string) => {
    if (!ready || linkProfileLoading) return;
    const conversation = conversationRef.current;
    const startedBy = userIdRef.current;
    followingRef.current = true;
    setLinkProfileLoading(true);
    setChatError(null);
    try {
      const profile = await postProfileFromLink(url);
      if (conversation !== conversationRef.current) return;
      setMessages((prev) => [
        ...prev,
        { id: id(), role: "user", text: addingLink(url) },
        {
          id: id(),
          role: "assistant",
          text: `Here's a quick profile from that link.${whenSaved()}`,
          link: profile,
        },
      ]);
      addWaiting(linkAddition(profile, addedBy(startedBy)));
    } catch (e) {
      if (conversation !== conversationRef.current) return;
      const msg = (e as Error).message;
      setChatError(msg);
      // The toast is read out, so it isn't announced as well.
      toast({
        title: "Couldn’t build profile from link",
        description: msg,
        variant: "destructive",
      });
    } finally {
      if (conversation === conversationRef.current) setLinkProfileLoading(false);
    }
  };

  const send = () => {
    void submitUserText(draft);
  };

  const uploadCvFromFile = async (file: File) => {
    const conversation = conversationRef.current;
    const startedBy = userIdRef.current;
    const showProblem = (message: string) => {
      setCvUploadState("error");
      setCvUploadError(`${file.name}: ${message}`);
      toast({
        title: `Couldn't add ${file.name}`,
        description: message,
        variant: "destructive",
      });
    };
    const problem = cvFileProblem(file);
    if (problem) {
      showProblem(problem);
      return;
    }
    followingRef.current = true;
    setCvUploadState("uploading");
    setCvUploadError(null);
    try {
      const bytes = await file.arrayBuffer();
      let binary = "";
      const chunk = new Uint8Array(bytes);
      for (let i = 0; i < chunk.length; i += 1) binary += String.fromCharCode(chunk[i]!);
      const contentBase64 = btoa(binary);
      const out = await extractCvFromUpload({
        filename: file.name,
        mimeType: file.type || "application/octet-stream",
        contentBase64,
      });
      if (conversation !== conversationRef.current) return;
      setCvFileName(file.name);
      setCvSummary(out.summary);
      setCvManifestPreview(out.manifestAppendBlock);
      setCvUploadState("parsed");
      setMessages((prev) => [
        ...prev,
        { id: id(), role: "user", text: uploadedCv(file.name) },
        {
          id: id(),
          role: "assistant",
          text: `We've read your CV.${whenSaved()}`,
        },
      ]);
      addWaiting(cvAddition(file.name, out.summary, addedBy(startedBy)));
    } catch (e) {
      if (conversation !== conversationRef.current) return;
      showProblem((e as Error).message);
    }
  };

  /** Their profile so far, with what one link adds to it. */
  const profileWith = (link: LinkDerivedProfile | null) => {
    const userName = user
      ? `${user.firstName} ${user.lastName}`.trim()
      : "Not signed in";
    const inviteResearch = inviteProfile?.researchSummary?.trim() ?? null;
    const linkSummary = link?.summary?.trim() ?? null;
    const researchParts: string[] = [];
    if (linkSummary) researchParts.push(linkSummary);
    if (link?.fromSearch) {
      researchParts.push("Additional context from web search was included.");
    }
    if (inviteResearch) {
      researchParts.push(`From your invitation:\n${inviteResearch}`);
    }
    return {
      name: link?.displayName?.trim() || userName,
      email: user?.email ?? inviteProfile?.email ?? "Unknown",
      inviteToken: inviteToken ?? null,
      inviteDescription: inviteProfile?.description ?? null,
      inviteResearchSummary:
        researchParts.length > 0 ? researchParts.join("\n\n") : null,
      headline: link?.title?.trim() ?? null,
      sourcePageUrl: link?.sourceUrl ?? null,
    };
  };

  const openCreateAccountFromProfilePreview = (name: string, link: LinkDerivedProfile | null) => {
    // Without a link, the only name here is what we show while nobody is signed in.
    addAuthCard("register", link ? { ...splitDisplayNameForRegister(name), from: link.sourceUrl } : undefined);
  };

  const continueInWorkspace = async () => {
    if (graduating) return;
    const about = aboutYouIn(messages);
    if (about?.text.trim() && !about.answer) {
      toast({
        title: "The text about you isn't on your profile yet",
        description: "Say yes or no to it in the chat, then continue.",
      });
      return;
    }
    if (listKind === "question" || listKind === "later") {
      toast({
        title: "You're not on the fellowship's list yet",
        description: "Say yes or no to it at the top of this page, then continue.",
      });
      return;
    }
    // This uses the invite, and only a yes may put someone on the fellowship's list.
    const mayUseInvite = !forFellowship || fellowshipList.onList === true;
    setGraduating(true);
    try {
      if (!(await saveWaiting())) {
        toast({
          title: "Something you added isn't on your profile yet",
          description: "Decide what happens to it below the chat, then continue.",
        });
        return;
      }
      await graduateOnboardingToWorkspace({
        messages: messages
          .filter((m) => m.role === "assistant" || m.role === "user")
          .map((m) => ({ role: m.role, content: m.text })),
        activeIntent: "workspace_transition",
        inviteToken: mayUseInvite ? (inviteProfile?.token ?? inviteToken ?? null) : null,
      });
      if (inviteProfile?.token && mayUseInvite) {
        const { message } = await applyInvite({
          inviteToken: inviteProfile.token,
          onboardingStep: "workspace_ready",
        });
        if (message) toast({ title: "Your invite wasn't added", description: message, duration: 20_000 });
      }
      clearSavedInterviews();
      navigate("/dashboard");
    } catch (e) {
      toast({
        title: "Could not continue to workspace",
        description: (e as Error).message,
        variant: "destructive",
      });
      // They may have been signed out. Then the page asks them to sign in again.
      void refresh();
    } finally {
      setGraduating(false);
    }
  };

  const busy = chatLoading || linkProfileLoading;

  return (
    <>
    {listView ? (
      <FellowshipListNote
        view={listView}
        busy={fellowshipList.busy}
        problem={fellowshipList.problem}
        textRef={listWordsRef}
        onJoin={fellowshipList.join}
        onDecline={fellowshipList.decline}
        onAsk={() => {
          setListNow(listWaits);
          askAboutListAgain();
        }}
        onCheck={() => void fellowshipList.check()}
      />
    ) : null}
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden font-mono border border-border bg-background">
      <header className="shrink-0 border-b border-border px-4 py-3 flex items-center justify-between gap-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
            Concierge
          </p>
          <button
            type="button"
            onClick={resetChatToHome}
            className="block text-left text-sm hover:underline underline-offset-4 decoration-border hover:decoration-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
          >
            Sourceful
          </button>
        </div>
        {user ? (
          <div className="flex items-center gap-2">
            <Link href="/dashboard">
              <a className={navButtonClass}>
                Dashboard
              </a>
            </Link>
            <button
              type="button"
              onClick={async () => {
                await logout();
                resetChatToHome();
              }}
              className={navButtonClass}
            >
              Logout
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setLoginModalOpen(true)}
            className={navButtonClass}
          >
            Login
          </button>
        )}
      </header>

      <div ref={chatRef} className="relative flex-1 min-h-0 overflow-y-auto px-4 py-6 space-y-10 custom-scrollbar">
        {!ready && (
          <p className="text-sm text-muted-foreground uppercase tracking-widest">
            Loading…
          </p>
        )}
        {notice && (
          <p
            ref={noticeRef}
            role="status"
            className="text-sm leading-relaxed break-words border border-border p-3"
          >
            {notice}
          </p>
        )}
        {bootstrapError && ready && (
          <p className="text-xs text-muted-foreground border border-border border-dashed p-2">
            {bootstrapError}
          </p>
        )}
        {showEntryPreview && (
          <div className="space-y-6 text-left pr-8">
            <p
              className="font-normal tracking-tight whitespace-pre-line text-foreground"
              style={{
                fontSize: `${PREVIEW_TITLE_FONT_REM}rem`,
                lineHeight: PREVIEW_TITLE_FONT_REM > 1.75 ? 1.15 : 1.35,
              }}
            >
              <TypewriterText
                text={entryOpeningLine}
                messageKey={`entry-preview-${previewSession}-${entryOpeningLine}`}
                msPerChar={5}
                onProgress={scrollWithEntry}
              />
            </p>
            <p
              className="text-sm font-normal tracking-normal leading-relaxed whitespace-pre-line text-foreground"
            >
              <TypewriterText
                text={SOURCEFUL_ABOUT_TEXT}
                messageKey={`entry-about-${previewSession}`}
                msPerChar={3}
                onProgress={scrollWithEntry}
              />
            </p>
            <div className="flex flex-wrap gap-2">
              {ENTRY_ACTION_PROMPTS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  disabled={chatLoading || linkProfileLoading}
                  onClick={(e) => {
                    // This button is about to go, and the keyboard's place would go with it.
                    if (p.value === HELP_ME_ONBOARD_PROMPT) askedForCardRef.current = e.currentTarget;
                    else goOnFromMessageBox();
                    void submitUserText(p.value);
                  }}
                  className="border border-border bg-background px-3 py-2 text-left text-xs font-medium leading-snug hover:bg-foreground hover:text-background transition-colors disabled:opacity-40 max-w-full sm:max-w-[20rem]"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {ready &&
          messages.map((m) => {
            if (m.role === "assistant" && m.whatIsSrOriginsBlock) {
              return (
                <ChatTurn key={m.id} from={m.role} className="text-left">
                  <WhatIsSrOriginsBlock
                    messageKey={m.id}
                    instant={restoredIdsRef.current.has(m.id)}
                    onTypewriterProgress={scheduleScrollToBottom}
                  />
                </ChatTurn>
              );
            }
            if (m.role === "assistant" && m.richOnboarding) {
              return (
                <ChatTurn
                  key={m.id}
                  from={m.role}
                  className="text-left"
                  card={{ id: cardId(m), name: "Ways to start" }}
                >
                  <OnboardingIntro
                    announce={announce}
                    inviteFirstName={inviteFirstName}
                    linkBusy={linkProfileLoading}
                    onAddLink={handleAddLink}
                    onUploadCv={uploadCvFromFile}
                    cvUploadState={cvUploadState}
                    cvFileName={cvFileName}
                    cvUploadError={cvUploadError}
                    cvPreview={cvManifestPreview}
                    onContinueInterview={() => {
                      if (busy) return;
                      goOnFromMessageBox();
                      void submitUserText(CONTINUE_INTERVIEW);
                    }}
                    onSkipOnboarding={() => addAuthCard("register")}
                  />
                </ChatTurn>
              );
            }
            if (m.authCardMode) {
              return (
                <ChatTurn
                  key={m.id}
                  from={m.role}
                  className="text-left pr-8"
                  card={{ id: cardId(m), name: "Your account" }}
                >
                  <OnboardingAuthCard
                    mode={m.authCardMode}
                    inviteProfile={inviteProfile}
                    inviteEmailFixed={stands === "yes"}
                    registerNamePrefill={m.authRegisterNamePrefill ?? null}
                    onLogin={async (email, password) => {
                      await completeLoginToDashboard(email, password);
                    }}
                    onRegister={createAccount}
                  />
                </ChatTurn>
              );
            }
            if (m.postAuthActions) {
              return (
                <ChatTurn key={m.id} from={m.role} className="text-left pr-8 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => inputRef.current?.focus()}
                    className="border border-border px-3 py-1.5 text-xs font-medium uppercase tracking-wider hover:bg-foreground hover:text-background transition-colors"
                  >
                    Continue onboarding
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void continueInWorkspace();
                    }}
                    className="border border-border px-3 py-1.5 text-xs font-medium uppercase tracking-wider hover:bg-foreground hover:text-background transition-colors disabled:opacity-60"
                    disabled={graduating}
                  >
                    {graduating ? "Opening workspace..." : "Continue in workspace"}
                  </button>
                </ChatTurn>
              );
            }
            if (m.inlineProfilePreview) {
              const inLine = waiting.find((a) => a.kind === "interview");
              return (
                <ChatTurn
                  key={m.id}
                  from={m.role}
                  className="text-left pr-8 max-w-xl"
                  card={{ id: cardId(m), name: "About you" }}
                >
                  <AboutYouCard
                    about={m.about ?? { text: "" }}
                    progress={!inLine ? "saved" : inLine.addedBy && saving ? "saving" : "waiting"}
                    signedIn={Boolean(user)}
                    onFellowshipList={typeof fellowshipList.onList === "boolean" ? fellowshipList.onList : null}
                    answers={ownAnswers(messages, replyFailed ? draft : "")}
                    onChange={(text) => setMessages((prev) => changeAboutYou(prev, { text, edited: true }))}
                    onYes={addAboutYou}
                    onNo={() => {
                      // The next question takes the keyboard before the card can say this.
                      if (listKind === "later") announce("We've left the text about you off your profile.");
                      setMessages((prev) => changeAboutYou(prev, { answer: "no" }));
                    }}
                    onReopen={() => {
                      changeWaiting(waitingRef.current.filter((a) => a.kind !== "interview"));
                      setMessages((prev) => changeAboutYou(prev, { answer: undefined }));
                    }}
                    onCreateAccount={() =>
                      openCreateAccountFromProfilePreview(
                        profileWith(linkDerivedProfile).name,
                        linkDerivedProfile,
                      )
                    }
                  />
                </ChatTurn>
              );
            }
            if (m.link) {
              const profileSummary = profileWith(m.link);
              return (
                <ChatTurn key={m.id} from={m.role} className="text-left pr-8 max-w-md space-y-4">
                  <p className="text-sm font-normal tracking-normal leading-relaxed break-words whitespace-pre-line text-foreground">
                    <TypewriterText
                      text={m.text}
                      messageKey={m.id}
                      instant={restoredIdsRef.current.has(m.id)}
                      msPerChar={3}
                      onProgress={scheduleScrollToBottom}
                    />
                  </p>
                  <InlineProfilePreview
                    name={profileSummary.name}
                    email={profileSummary.email}
                    inviteToken={profileSummary.inviteToken}
                    description={profileSummary.inviteDescription}
                    researchSummary={profileSummary.inviteResearchSummary}
                    headline={profileSummary.headline}
                    sourcePageUrl={profileSummary.sourcePageUrl}
                  />
                  <ProfilePreviewFollowUp
                    signedIn={Boolean(user)}
                    onCreateAccount={() => openCreateAccountFromProfilePreview(profileSummary.name, m.link ?? null)}
                    onWriteAboutYou={openAboutYou}
                  />
                </ChatTurn>
              );
            }
            if (m.role === "user") {
              return (
                <ChatTurn key={m.id} from={m.role} className="text-right pl-8">
                  <p className="text-sm font-normal tracking-tight leading-relaxed break-words whitespace-pre-line text-foreground">
                    {m.text}
                  </p>
                </ChatTurn>
              );
            }
            return (
              <ChatTurn key={m.id} from={m.role} className="text-left pr-8">
                <p className="text-sm font-normal tracking-normal leading-relaxed break-words whitespace-pre-line text-foreground">
                  <TypewriterText
                    text={m.text}
                    messageKey={m.id}
                    instant={restoredIdsRef.current.has(m.id)}
                    msPerChar={3}
                    onProgress={scheduleScrollToBottom}
                  />
                </p>
              </ChatTurn>
            );
          })}
        {(chatLoading || linkProfileLoading) && (
          <div className="text-left pr-8">
            <ChatTypingIndicator />
            {linkProfileLoading ? (
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mt-2">
                Reading your link…
              </p>
            ) : (
              <p className="sr-only">Sourceful is typing…</p>
            )}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="shrink-0 border-t border-border px-4 py-3 bg-card/30">
        {announcements}
        <div role="status" className="sr-only">
          <p key={leftOut.count}>{leftOut.line}</p>
        </div>
        {saveProblem && !saving && (
          <div
            role="alert"
            className="text-xs text-destructive mb-2 border border-destructive/50 px-2 py-1.5 space-y-2"
          >
            <p ref={questionRef} tabIndex={-1} className={questionClass}>
              {saveProblem.text}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-disabled={!settled}
                onClick={() => {
                  if (!settled) return;
                  answeredRef.current = true;
                  followingRef.current = true;
                  void saveWaiting();
                }}
                className={answerClass}
              >
                Try again
              </button>
              <button
                type="button"
                aria-disabled={!settled}
                onClick={() => settled && sayNo(saveProblem.addition, true)}
                className={answerClass}
              >
                Leave it out
              </button>
            </div>
          </div>
        )}
        {toAskAbout && !saving && !saveProblem && (
          <div
            // A new question is a new box, so the "No" they just pressed doesn't keep the focus.
            key={askedKey}
            role="status"
            className="text-xs mb-2 border border-border px-2 py-1.5 space-y-2"
          >
            <p ref={questionRef} tabIndex={-1} className={questionClass}>
              Add {nameOf(toAskAbout)} to your profile?{" "}
              {toAskAbout.kind === "interview"
                ? "You said yes to it before you signed in."
                : "It was added before you signed in."}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-disabled={!settled}
                onClick={() => settled && sayYes(toAskAbout)}
                className={answerClass}
              >
                Yes, add it
              </button>
              <button
                type="button"
                aria-disabled={!settled}
                onClick={() => settled && sayNo(toAskAbout)}
                className={answerClass}
              >
                No, forget it
              </button>
            </div>
          </div>
        )}
        {saving && (
          <p role="status" className="text-xs text-muted-foreground mb-2">
            Adding to your profile…
          </p>
        )}
        {chatError && (
          <div className="text-xs text-destructive mb-2 border border-destructive/50 px-2 py-1.5 space-y-2">
            <p>{chatError}</p>
            {replyFailed ? (
              <button type="button" onClick={openAboutYou} className={navButtonClass}>
                Write about yourself instead
              </button>
            ) : null}
          </div>
        )}
        <div
          ref={composerRef}
          role="group"
          aria-label="Your message"
          tabIndex={-1}
          className="relative w-full text-left focus:outline-none"
        >
          <input
            ref={cvFileRef}
            type="file"
            className="hidden"
            accept={CV_ACCEPT}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                void uploadCvFromFile(f);
              }
              e.target.value = "";
            }}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="absolute left-0 bottom-1.5 p-0.5 text-foreground hover:opacity-80 transition-opacity disabled:opacity-40"
                disabled={!ready || chatLoading || linkProfileLoading}
                aria-label="Add attachment"
              >
                <Plus className="w-6 h-6" strokeWidth={1.5} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="font-mono text-xs">
              <DropdownMenuItem
                onSelect={() => {
                  cvFileRef.current?.click();
                }}
              >
                CV
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  setDraft((d) => (d ? `${d}\n` : "") + "https://");
                  inputRef.current?.focus();
                  toast({
                    title: "Website",
                    description: "Add your URL in the message, then send.",
                  });
                }}
              >
                Website
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <label htmlFor="home-chat-input" className="sr-only">
            Message
          </label>
          <textarea
            ref={inputRef}
            id="home-chat-input"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="Reply…"
            // Disabling it would drop the keyboard's place while the answer is on its way. On a touch
            // screen we do, so that the keyboard makes room for the answer.
            disabled={!ready || (busy && window.matchMedia("(pointer: coarse)").matches)}
            readOnly={busy}
            className="w-full min-h-[2.5rem] max-h-24 resize-none bg-transparent border-0 pl-9 pr-14 py-1.5 text-xs leading-snug text-left placeholder:text-muted-foreground focus:outline-hidden focus:ring-0 focus:shadow-[inset_0_-1px_0_hsl(var(--foreground))] rounded-none font-mono disabled:opacity-50 read-only:opacity-50"
          />
          <button
            type="button"
            onClick={() => void send()}
            disabled={!ready}
            aria-disabled={busy}
            className="absolute right-0 bottom-1 p-0.5 text-foreground hover:opacity-80 transition-opacity disabled:opacity-40 aria-disabled:opacity-40"
            aria-label="Send"
          >
            <ArrowUpCircle className="w-7 h-7" strokeWidth={1.5} />
          </button>
        </div>
        <HumanCheckNote signedIn={Boolean(user)} />
      </div>
      <ProfileSummaryDrawer
        open={profileDrawerOpen}
        onOpenChange={setProfileDrawerOpen}
        profile={profileWith(linkDerivedProfile)}
        aboutYou={waiting.length === 0 && aboutYouIn(messages)?.answer === "yes" ? aboutYouIn(messages)!.text : null}
      />
      <Dialog open={loginModalOpen} onOpenChange={setLoginModalOpen}>
        <DialogContent className="max-w-md border border-border font-mono">
          <DialogHeader>
            <DialogTitle className="text-xs uppercase tracking-widest">Login</DialogTitle>
          </DialogHeader>
          <OnboardingAuthCard
            mode="login"
            inviteProfile={inviteProfile}
            inviteEmailFixed={stands === "yes"}
            registerNamePrefill={null}
            onLogin={completeLoginToDashboard}
            onRegister={createAccount}
          />
        </DialogContent>
      </Dialog>
    </div>
    </>
  );
}
