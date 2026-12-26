import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast";

/**
 * Tells someone that their role opens more now, and lets them choose when to load the page again.
 * It stays until they do or close it, apart from the passing messages, which would take its place.
 * It's at the top and small, to keep clear of the boxes people type in.
 */
export function MoreAccess({ onLoadAgain, onClose }: { onLoadAgain: () => void; onClose: () => void }) {
  return (
    <ToastProvider duration={Infinity}>
      <Toast
        open
        onOpenChange={(open) => !open && onClose()}
        className="flex-col items-start space-x-0 gap-2 p-4 pr-8 data-[state=open]:sm:slide-in-from-top-full"
      >
        <div className="grid gap-1">
          <ToastTitle>You can open more now</ToastTitle>
          <ToastDescription>
            Load the page again to see what's new. It clears what you're typing, so finish or copy
            that first.
          </ToastDescription>
        </div>
        <ToastAction altText="Load the page again to see what's new" onClick={onLoadAgain}>
          Load again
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
