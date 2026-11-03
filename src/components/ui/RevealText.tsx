// Fades a just-arrived reply in word by word, the way streamed answers read. The whole
// text is in the DOM from the first render (screen readers get it at once, layout doesn't
// shift); only each word's opacity animates, and only without prefers-reduced-motion.
const MAX_STEP_MS = 35;
const MAX_TOTAL_MS = 1400;

export function RevealText({ text, animate }: { text: string; animate: boolean }) {
  if (!animate) return <>{text}</>;

  const tokens = text.split(/(\s+)/);
  const wordCount = tokens.filter((token) => token.trim()).length;
  const step = Math.min(MAX_STEP_MS, MAX_TOTAL_MS / Math.max(wordCount, 1));
  let wordIndex = 0;

  return (
    <>
      {tokens.map((token, index) =>
        token.trim() ? (
          <span
            key={index}
            className="reveal-word"
            style={{ animationDelay: `${Math.round(wordIndex++ * step)}ms` }}
          >
            {token}
          </span>
        ) : (
          token
        ),
      )}
    </>
  );
}
