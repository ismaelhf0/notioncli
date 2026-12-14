import { useState } from "react";
import { Box, Text, useApp, useInput } from "ink";
import { APIErrorCode, isNotionClientError } from "@notionhq/client";
import { TextInput } from "./TextInput.js";
import { base, muted, accentStyle, SPINNER_FRAMES, C } from "./theme.js";
import {
  credentialsPath,
  extractNotionId,
  findDataSourceId,
  getToken,
  saveCredentials,
} from "../config.js";
import { OFFLINE_MESSAGE, isNetworkError, makeClient, mapNotionError, resetClient } from "../notion/client.js";

interface Props {
  onDone: () => void;
}

/**
 * Resolve what the user pasted to a data source id. Accepts a data source id
 * directly, or a database id / URL (whose first data source is used).
 */
export async function resolveDataSource(token: string, id: string): Promise<{ id: string; title: string }> {
  const client = makeClient(token);
  try {
    const ds = (await client.dataSources.retrieve({ data_source_id: id })) as {
      id: string;
      title?: { plain_text: string }[];
    };
    return { id: ds.id, title: plainTitle(ds.title) };
  } catch (err) {
    if (!(isNotionClientError(err) && err.code === APIErrorCode.ObjectNotFound)) throw err;
  }
  // Not a data source id: maybe the database id from the page URL.
  const db = (await client.databases.retrieve({ database_id: id })) as {
    title?: { plain_text: string }[];
    data_sources?: { id: string; name?: string }[];
  };
  const first = db.data_sources?.[0];
  if (!first) throw new Error("That database has no data sources.");
  return { id: first.id, title: first.name || plainTitle(db.title) };
}

const plainTitle = (t?: { plain_text: string }[]) => (t ?? []).map((x) => x.plain_text).join("") || "untitled";

/** First-run screen: asks for the Notion token and database, checks them, saves them. */
export function Setup({ onDone }: Props) {
  const { exit } = useApp();
  // Pre-fill anything already known (e.g. token from env, only id missing).
  const [token, setToken] = useState(getToken() ?? "");
  const [dsInput, setDsInput] = useState(findDataSourceId() ?? "");
  const [focus, setFocus] = useState(token ? 1 : 0);
  const [busy, setBusy] = useState(false);
  const [frame, setFrame] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [savedIn, setSavedIn] = useState("");

  const submit = async () => {
    const t = token.replace(/\s+/g, "");
    if (!t) {
      setError("Paste your integration token first.");
      setFocus(0);
      return;
    }
    const id = extractNotionId(dsInput);
    if (!id) {
      setError("Couldn't find a Notion id in that. Paste the database URL or its id.");
      setFocus(1);
      return;
    }
    setBusy(true);
    setError(null);
    const spin = setInterval(() => setFrame((f) => (f + 1) % SPINNER_FRAMES.length), 80);
    try {
      const ds = await resolveDataSource(t, id);
      const where = saveCredentials({ token: t, dataSourceId: ds.id });
      resetClient();
      setSaved(ds.title);
      setSavedIn(where === "keyring" ? "the system keyring" : credentialsPath());
      setTimeout(onDone, 900);
    } catch (err) {
      const msg = isNetworkError(err)
        ? OFFLINE_MESSAGE
        : isNotionClientError(err)
        ? mapNotionError(err as { code: string; message: string }).message
        : err instanceof Error
          ? err.message
          : String(err);
      setError(msg);
    } finally {
      clearInterval(spin);
      setBusy(false);
    }
  };

  useInput(
    (_input, key) => {
      if (key.escape) {
        exit();
        return;
      }
      if (key.tab || key.downArrow || key.upArrow) {
        setFocus((f) => (f === 0 ? 1 : 0));
        return;
      }
      if (key.return) {
        if (focus === 0) setFocus(1);
        else void submit();
      }
    },
    { isActive: !busy && !saved },
  );

  const label = (i: number, text: string) => (
    <Text {...(focus === i ? accentStyle : muted)}>{focus === i ? "› " : "  "}{text.padEnd(10)}</Text>
  );

  return (
    <Box flexDirection="column" paddingX={1} paddingY={1}>
      <Text {...accentStyle}>▓▓ nt · setup</Text>
      <Text {...muted}>No Notion credentials found. Enter them once; they're saved for next time.</Text>
      <Box marginTop={1} flexDirection="column">
        <Text {...muted}>1. notion.so/my-integrations → New integration (Internal) → copy the secret</Text>
        <Text {...muted}>2. In Notion, open the Tasks Tracker → ••• → Connections → add the integration</Text>
        <Text {...muted}>3. Copy the database link (••• → Copy link) and paste it below</Text>
      </Box>
      <Box marginTop={1} flexDirection="column">
        <Box>
          {label(0, "Token")}
          <TextInput value={token} onChange={setToken} focus={focus === 0 && !busy && !saved} mask="•" placeholder="ntn_… / secret_…" />
        </Box>
        <Box>
          {label(1, "Database")}
          <TextInput value={dsInput} onChange={setDsInput} focus={focus === 1 && !busy && !saved} placeholder="database URL or id" />
        </Box>
      </Box>
      <Box marginTop={1}>
        {saved ? (
          <Text {...accentStyle}>✓ Connected to “{saved}”. Token saved in {savedIn}.</Text>
        ) : busy ? (
          <Text {...base}>{SPINNER_FRAMES[frame]} checking with Notion…</Text>
        ) : error ? (
          <Text color={C.red}>✗ {error}</Text>
        ) : (
          <Text {...muted}>tab switch field · enter next / save · esc quit</Text>
        )}
      </Box>
    </Box>
  );
}
