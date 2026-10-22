import React from "react";
import { render } from "ink";
import { App } from "./App.js";
import { TERM_FG, TERM_BG } from "./theme.js";
import { playBoot } from "./fx.js";

const osc = (code: number, color: string) => `\x1b]${code};${color}\x07`;
// alt screen, home, hide cursor, set terminal fg(10)/bg(11) for the CRT look
const ENTER_ALT =
  "\x1b[?1049h\x1b[H\x1b[?25l" + osc(10, TERM_FG) + osc(11, TERM_BG) + "\x1b[2J\x1b[H";
// reset fg(110)/bg(111), show cursor, leave alt screen
const EXIT_ALT = "\x1b]110\x07\x1b]111\x07\x1b[?25h\x1b[?1049l";

export async function startUI(): Promise<void> {
  if (!process.stdout.isTTY) {
    // Not an interactive terminal — fall back to a plain list.
    const { cmdLs } = await import("../commands/ls.js");
    await cmdLs({});
    return;
  }

  process.stdout.write(ENTER_ALT);
  const restore = () => process.stdout.write(EXIT_ALT);
  process.on("exit", restore);

  await playBoot();

  const app = render(React.createElement(App), { exitOnCtrlC: true });
  try {
    await app.waitUntilExit();
  } finally {
    process.off("exit", restore);
    restore();
  }
}
