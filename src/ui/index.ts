import React from "react";
import { render, useApp } from "ink";
import { App } from "./App.js";
import { Setup } from "./Setup.js";
import { hasCredentials } from "../config.js";
import { TERM_FG, TERM_BG } from "./theme.js";
import { playBoot } from "./fx.js";
import { keySplittingStdin } from "./keys.js";

const osc = (code: number, color: string) => `\x1b]${code};${color}\x07`;
// alt screen, home, hide cursor, set terminal fg(10)/bg(11) for the CRT look
const enterAlt = () =>
  "\x1b[?1049h\x1b[H\x1b[?25l" + osc(10, TERM_FG) + osc(11, TERM_BG) + "\x1b[2J\x1b[H";
// reset fg(110)/bg(111), show cursor, leave alt screen
const EXIT_ALT = "\x1b]110\x07\x1b]111\x07\x1b[?25h\x1b[?1049l";

/** Show the setup screen first when credentials are missing (or when forced), then the app. */
function Root({
  needSetup,
  setupOnly,
  startInSettings,
}: {
  needSetup: boolean;
  setupOnly: boolean;
  startInSettings: boolean;
}) {
  const { exit } = useApp();
  const [setup, setSetup] = React.useState(needSetup);
  // bumped after a re-login so the app remounts and loads the new database
  const [session, setSession] = React.useState(0);
  if (setup) {
    return React.createElement(Setup, {
      // `nt login` exits after saving; plain `nt` continues into the task list.
      onDone: () => {
        if (setupOnly) return exit();
        setSession((n) => n + 1);
        setSetup(false);
      },
    });
  }
  return React.createElement(App, {
    key: session,
    startInSettings: startInSettings && session === 0,
    onRelogin: () => setSetup(true),
    onLoggedOut: () => setSetup(true),
  });
}

export async function startUI(opts: { forceSetup?: boolean; settings?: boolean } = {}): Promise<void> {
  const needSetup = Boolean(opts.forceSetup) || !hasCredentials();
  if (!process.stdout.isTTY) {
    if (needSetup) {
      throw new Error("No Notion credentials. Run `nt` or `nt login` in an interactive terminal to set them up.");
    }
    // Not an interactive terminal — fall back to a plain list.
    const { cmdLs } = await import("../commands/ls.js");
    await cmdLs({});
    return;
  }

  process.stdout.write(enterAlt());
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    process.stdout.write(EXIT_ALT);
  };
  process.on("exit", restore);
  // Killed, terminal closed, or crashed: still give the terminal its colors back.
  const onSignal = (sig: NodeJS.Signals) => {
    restore();
    process.exit(128 + (sig === "SIGHUP" ? 1 : sig === "SIGINT" ? 2 : 15));
  };
  const onCrash = (err: unknown) => {
    restore();
    console.error(err);
    process.exit(1);
  };
  const signals: NodeJS.Signals[] = ["SIGTERM", "SIGHUP", "SIGINT"];
  for (const sig of signals) process.on(sig, onSignal);
  process.on("uncaughtException", onCrash);
  process.on("unhandledRejection", onCrash);

  if (!needSetup) await playBoot();

  const app = render(
    React.createElement(Root, {
      needSetup,
      setupOnly: Boolean(opts.forceSetup),
      startInSettings: Boolean(opts.settings),
    }),
    { exitOnCtrlC: true, stdin: keySplittingStdin(process.stdin) },
  );

  try {
    await app.waitUntilExit();
  } finally {
    process.off("exit", restore);
    for (const sig of signals) process.off(sig, onSignal);
    process.off("uncaughtException", onCrash);
    process.off("unhandledRejection", onCrash);
    restore();
  }
}
