import { open } from "node:fs/promises";
import { CARD_LIMIT, fingerprint, readCard, type CardIssue, type CardRecord } from "../cards/envelope.js";

const SET_LIMIT = 12 * CARD_LIMIT;
const MAX_SOURCES = 48;
export type Evidence = Pick<CardRecord, "card" | "edition" | "offset" | "end" | "fingerprint"> & { source: string };
export type Observation = CardRecord & { source: string };
export type Sources = {
  records: Observation[];
  files: { source: string; card: number | null; physical: number; accepted: number; fingerprint: string; issues: CardIssue[] }[];
  physical: number;
};
type Material = { source: string; bytes: Buffer };
type Ticket = { source: string; path: string };

function label(x: unknown) {
  if (typeof x !== "string" || !/^[a-zA-Z0-9_-]{1,48}$/.test(x)) throw new RangeError("invalid source identity");
  return x;
}

function path(x: unknown) {
  if (typeof x !== "string" || !x || x.includes("\0")) throw new TypeError("source path must be a file name");
  return x;
}

function order<T extends { source: string }>(input: readonly T[]) {
  if (input.length < 1 || input.length > MAX_SOURCES) throw new RangeError("source count outside limits");
  const named = input.map(item => ({ ...item, source: label(item.source) }));
  if (new Set(named.map(x => x.source)).size !== named.length) throw new RangeError("a source occurs twice");
  return named.sort((a, b) => a.source.localeCompare(b.source, "en"));
}

export function manifest(x: unknown): Ticket[] {
  if (!Array.isArray(x)) throw new TypeError("expected a list of card sources");
  return order(x.map(row => {
    if (row === null || typeof row !== "object" || Object.keys(row).length !== 2) {
      throw new TypeError("each source requires a name and path");
    }
    return { source: label(row.source), path: path(row.path) };
  }));
}

async function boundedFile(filename: string, cap: number) {
  const file = await open(filename, "r");
  try {
    const size = await file.stat();
    if (!size.isFile() || size.size > cap) throw new RangeError("source exceeds the accessible byte allowance");
    const bytes = Buffer.alloc(size.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const read = await file.read(bytes, used, bytes.length - used, used);
      if (!read.bytesRead) break;
      used += read.bytesRead;
    }
    const after = await file.stat();
    if (used !== size.size || after.mtimeMs !== size.mtimeMs || after.ctimeMs !== size.ctimeMs) {
      throw new Error("source changed during read");
    }
    return bytes.subarray(0, used);
  } finally {
    await file.close();
  }
}

export async function readManifest(filename: string) {
  const input = await boundedFile(filename, 64 * 1024);
  return manifest(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(input)));
}

export function ingest(input: readonly Material[]): Sources {
  const state: Sources = { records: [], files: [], physical: 0 };
  for (const { source, bytes } of order(input)) {
    state.physical += bytes.length;
    if (state.physical > SET_LIMIT) throw new RangeError("card set exceeds aggregate byte allowance");
    const read = readCard(bytes);
    state.files.push({ source, card: read.card, physical: read.bytes, accepted: read.rows.length,
      fingerprint: fingerprint(bytes), issues: read.issues });
    for (const row of read.rows) state.records.push({ source, ...row });
  }
  return state;
}

export async function readSources(tickets: readonly Ticket[]) {
  const ordered = order(tickets);
  const materials: Material[] = [];
  const paths = new Map<string, string>();
  let budget = SET_LIMIT;
  for (const record of ordered) {
    const source = await boundedFile(record.path, Math.min(CARD_LIMIT, budget));
    budget -= source.length;
    materials.push({ source: record.source, bytes: source });
    paths.set(record.source, record.path);
  }
  return { state: ingest(materials), find: async (item: Evidence) => {
    const name = paths.get(item.source);
    if (!name) return null;
    const length = item.end - item.offset;
    if (!Number.isSafeInteger(item.offset) || !Number.isSafeInteger(item.end)
        || item.offset < 10 || length < 14 || length > 216 || item.end > CARD_LIMIT) return null;
    const file = await open(name, "r");
    try {
      const entry = await file.stat();
      if (!entry.isFile() || entry.size > CARD_LIMIT || item.end > entry.size) return null;
      const bytes = Buffer.alloc(length);
      let cursor = 0;
      while (cursor < length) {
        const chunk = await file.read(bytes, cursor, length - cursor, item.offset + cursor);
        if (!chunk.bytesRead) return null;
        cursor += chunk.bytesRead;
      }
      const after = await file.stat();
      return entry.mtimeMs === after.mtimeMs && entry.ctimeMs === after.ctimeMs && entry.size === after.size ? bytes : null;
    } finally {
      await file.close();
    }
  } };
}

export function sourceLocation(item: Observation): Evidence {
  const { source, card, edition, offset, end, fingerprint } = item;
  return { source, card, edition, offset, end, fingerprint };
}
