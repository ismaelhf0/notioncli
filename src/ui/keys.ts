/**
 * Ink 5 treats each chunk read from stdin as ONE key press. When keys arrive
 * faster than a frame (holding an arrow key, fast typing, pasting, tmux
 * send-keys) several presses share a chunk and all but the first are lost or
 * misread. This splits a chunk into individual key sequences so every press
 * is handled.
 */

// CSI (ESC [ … final), SS3 (ESC O x), ESC + one char (alt/meta), or one code point.
// eslint-disable-next-line no-control-regex
const KEY_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1bO[\s\S]|\x1b[^\x1b]|[\s\S]/gu;

export function splitKeys(chunk: string): string[] {
  return chunk.match(KEY_RE) ?? [];
}

/**
 * Wrap a TTY stdin so that `read()` hands Ink one key at a time. Everything
 * else (raw mode, listeners, ref/unref) goes straight to the real stream.
 */
export function keySplittingStdin(stdin: NodeJS.ReadStream): NodeJS.ReadStream {
  const pending: string[] = [];
  return new Proxy(stdin, {
    get(target, prop, receiver) {
      if (prop === "read") {
        return () => {
          if (pending.length === 0) {
            const chunk = target.read();
            if (chunk === null) return null;
            pending.push(...splitKeys(String(chunk)));
          }
          return pending.shift() ?? null;
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
