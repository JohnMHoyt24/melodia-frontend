import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

// Animates its height whenever its content's height changes - e.g. a loading placeholder
// swapped for a tracklist - so content below glides instead of jumping. The first
// measurement applies instantly (height starts unset, and `auto` isn't animatable).
export function AutoHeight({ children, className }: { children: ReactNode; className?: string }) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();

  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;
    const observer = new ResizeObserver(([entry]) => {
      setHeight(entry.borderBoxSize?.[0]?.blockSize ?? inner.offsetHeight);
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={["auto-height", className].filter(Boolean).join(" ")} style={{ height }}>
      <div ref={innerRef}>{children}</div>
    </div>
  );
}
