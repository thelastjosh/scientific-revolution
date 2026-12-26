import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast";

const OPENED: Record<string, { news: string; button: string; path: string }> = {
  reviewer: {
    news: "You can read the fellowship list now",
    button: "Open the list",
    path: "/publicai/policy-fellowship/review",
  },
  admin: { news: "You can use the admin pages now", button: "Open the admin pages", path: "/admin" },
};

/**
 * Tells someone what their new role opens, and lets them choose when to go there on a fresh page.
 * It stays until they do or close it, apart from the passing messages, which would take its place.
 * It's at the top and small, to keep clear of the boxes people type in.
 */
export function MoreAccess({
  role,
  onOpen,
  onClose,
}: {
  role: string;
  onOpen: (path: string) => void;
  onClose: () => void;
}) {
  const opened = OPENED[role];
  if (!opened) return null;
  return (
    <ToastProvider duration={Infinity}>
      <Toast
        open
        onOpenChange={(open) => !open && onClose()}
        className="flex-col items-start space-x-0 gap-2 p-4 pr-8 data-[state=open]:sm:slide-in-from-top-full"
      >
        <div className="grid gap-1">
          <ToastTitle>{opened.news}</ToastTitle>
          <ToastDescription>
            Going there clears what you're typing here, so finish or copy it first.
          </ToastDescription>
        </div>
        <ToastAction altText={opened.button} onClick={() => onOpen(opened.path)}>
          {opened.button}
        </ToastAction>
        <ToastClose className="opacity-100" />
      </Toast>
      <ToastViewport
        label="Your role ({hotkey})"
        className="pointer-events-none sm:inset-x-0 sm:top-0 sm:bottom-auto sm:mx-auto"
      />
    </ToastProvider>
  );
}
