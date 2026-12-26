import { useCallback, useState } from "react";

/** Long enough for a screen reader to pick a line up. After that, nobody should come across it twice. */
const KEEP_MS = 10_000;

let count = 0;

/**
 * Lines that a screen reader says without the focus moving. Put `region` on the page once and keep it
 * there: a region that arrives together with its text often stays silent.
 */
export function useAnnouncer() {
  const [lines, setLines] = useState<{ key: number; text: string }[]>([]);

  const announce = useCallback((text: string) => {
    count += 1;
    const line = { key: count, text };
    setLines((prev) => [...prev, line]);
    setTimeout(() => setLines((prev) => prev.filter((l) => l !== line)), KEEP_MS);
  }, []);
  const clear = useCallback(() => setLines([]), []);

  // Not role="status": that one is read as a whole again whenever a line is added.
  const region = (
    <div aria-live="polite" aria-atomic="false" aria-relevant="additions" className="sr-only">
      {lines.map((line) => (
        <p key={line.key}>{line.text}</p>
      ))}
    </div>
  );

  return { announce, clear, region };
}
