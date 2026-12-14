import { TERM_FG, ACCENT } from "./theme.js";
import { FxName, effectOn } from "../settings.js";

// Which retro animations run: Settings → Look & feel, or NT_FX
// (on | off | "boot,afterglow,blink,flicker") which overrides the settings.
export type { FxName };

export function fx(name: FxName): boolean {
  return effectOn(name);
}

// afterglow duration (ms) a changed row stays "hot"
export const GLOW_MS = 450;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * CRT power-on animation. Writes directly to stdout before Ink mounts.
 * Skippable by any keypress. Assumes we're already in the alt screen.
 */
export async function playBoot(): Promise<void> {
  const out = process.stdout;
  if (!out.isTTY || !fx("boot")) return;

  const cols = out.columns ?? 80;
  const rows = out.rows ?? 24;

  // allow skipping
  let skip = false;
  const stdin = process.stdin;
  const onData = () => {
    skip = true;
  };
  const hadRaw = stdin.isTTY ? (stdin.isRaw ?? false) : false;
  if (stdin.isTTY) {
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  }

  const write = (s: string) => out.write(s);
  const home = "\x1b[H";
  const clear = "\x1b[2J\x1b[H";
  const at = (r: number, c: number) => `\x1b[${r};${c}H`;
  const bright = `\x1b[1m`;
  const reset = `\x1b[22m`;

  try {
    write(clear + "\x1b[?25l");

    // 1) scanline sweep down the screen
    const sweepRows = Math.min(rows, 30);
    for (let r = 1; r <= sweepRows && !skip; r++) {
      write(at(r, 1) + bright + "─".repeat(cols) + reset);
      await sleep(7);
      write(at(r, 1) + " ".repeat(cols)); // erase trail
    }

    if (!skip) {
      write(clear);
      // 2) logo + typed boot log
      const logo = ["  ▓▓▓  nt  ▓▓▓", "  notion tasks tracker"];
      let line = 2;
      for (const l of logo) {
        write(at(line++, 4) + bright + l + reset);
      }
      line++;

      const bootLog = [
        "NT-OS v0.1 ............ boot",
        "phosphor array ....... OK",
        "data source link ..... OK",
        "schema cache ......... loaded",
        "tasks ................ ready",
      ];
      for (const msg of bootLog) {
        if (skip) break;
        write(at(line, 4));
        for (const ch of msg) {
          if (skip) {
            write(msg.slice(msg.indexOf(ch)));
            break;
          }
          write(ch);
          await sleep(9);
        }
        line++;
        await sleep(60);
      }
      if (!skip) await sleep(220);
    }
  } finally {
    if (stdin.isTTY) {
      stdin.off("data", onData);
      stdin.setRawMode(hadRaw);
    }
    process.stdout.write(clear + home);
  }
}

// re-export so callers can color custom frames if needed
export { TERM_FG, ACCENT };
