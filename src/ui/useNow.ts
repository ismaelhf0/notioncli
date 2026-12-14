import { useEffect, useState } from "react";

/**
 * Current time, re-rendering on each `stepMs` boundary (1000 → exactly when
 * the second changes, 60000 → on the minute). Aligned with setTimeout rather
 * than a drifting setInterval, and cleaned up on unmount.
 */
export function useNow(stepMs: number, active = true): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    // catch up right away when (re)activated: the app may have sat on another
    // view past midnight
    setNow(new Date());
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const t = Date.now();
      setNow(new Date(t));
      // +5ms so we land just after the boundary, never just before it
      timer = setTimeout(tick, stepMs - (t % stepMs) + 5);
    };
    timer = setTimeout(tick, stepMs - (Date.now() % stepMs) + 5);
    return () => clearTimeout(timer);
  }, [stepMs, active]);
  return now;
}
