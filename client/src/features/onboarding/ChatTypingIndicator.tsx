/** Three-dot “thinking” row for assistant responses. The chat says in words what is going on. */
export function ChatTypingIndicator() {
  return (
    <div className="flex items-center gap-1.5 py-1 pl-0.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="typing-dot h-1.5 w-1.5 rounded-full bg-muted-foreground"
          style={{ animationDelay: `${i * 160}ms` }}
        />
      ))}
    </div>
  );
}
