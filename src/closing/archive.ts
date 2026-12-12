import { open, link, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fingerprint } from "../cards/envelope.js";
import { number, TIME } from "../cards/records.js";
import type { Evidence, Sources } from "../intake/sources.js";
import { Register } from "../tournament/register.js";
import { tables } from "../tournament/standings.js";
import { bytes, locations, proof, PROOF_LIMIT, scoreboard } from "./accounting.js";

const SEAL = "COURT-CLOSURE-1";
const FILE_LIMIT = 4 * 1024 * 1024;
type Header = { version: typeof SEAL; group: number; time: number; outcome: string; evidence: Evidence[] };
export type Receipt = Header & { stamp: string };

function digest(row: unknown) {
  return fingerprint(Buffer.from(JSON.stringify(row)));
}

export function closeGroup(input: Sources, group: number, time: number) {
  number(group, 1, 10, "group");
  const register = new Register(input, time);
  const table = tables(register).find(x => x.group === group);
  if (!table || !table.qualifiers.length) return { closed: false as const, cause: "group has unresolved matches or qualifying ties" };
  const evidence = locations([
    ...table.matches.flatMap(item => item.evidence),
    ...table.rows.flatMap(item => register.team(item.team.id)?.evidence ?? []),
  ]);
  if (bytes(evidence) > PROOF_LIMIT) return { closed: false as const, cause: "group evidence exceeds archive allowance" };
  const board = scoreboard(table);
  const header: Header = { version: SEAL, group, time, outcome: digest(board), evidence };
  return { closed: true as const, receipt: { ...header, stamp: digest(header) }, board };
}

export function validateReceipt(raw: unknown): Receipt {
  if (!raw || typeof raw !== "object" || Object.keys(raw).length !== 6 || !("version" in raw) || raw.version !== SEAL
      || !("group" in raw) || !("time" in raw) || !("outcome" in raw) || !("stamp" in raw) || !("evidence" in raw)) {
    throw new RangeError("unsupported closure receipt");
  }
  const header: Header = { version: SEAL, group: number(raw.group, 1, 10, "group"),
    time: number(raw.time, 0, TIME, "closure time"), outcome: String(raw.outcome), evidence: proof(raw.evidence) };
  if (!/^[a-f0-9]{64}$/.test(header.outcome) || !header.evidence.length || raw.stamp !== digest(header)) {
    throw new RangeError("closure receipt is inconsistent");
  }
  return { ...header, stamp: raw.stamp };
}

export async function replayClosure(input: Sources, value: unknown, read: (e: Evidence) => Promise<Buffer | null>) {
  const previously = validateReceipt(value);
  for (const location of previously.evidence) {
    const material = await read(location);
    if (!material || fingerprint(material) !== location.fingerprint) {
      return { ok: false as const, evidence: location, cause: "archive no longer has the referenced card bytes" };
    }
  }
  const reconstructed = closeGroup(input, previously.group, previously.time);
  return reconstructed.closed && reconstructed.receipt.stamp === previously.stamp
    ? { ok: true as const, board: reconstructed.board }
    : { ok: false as const, cause: "at the recorded time the archive does not reproduce the sealed decision" };
}

export async function readReceipt(filename: string) {
  const file = await open(filename, "r");
  try {
    const entry = await file.stat();
    if (!entry.isFile() || entry.size > FILE_LIMIT) throw new RangeError("receipt file size outside bounds");
    const data = Buffer.alloc(entry.size + 1);
    let filled = 0;
    while (filled < data.length) {
      const part = await file.read(data, filled, data.length - filled, filled);
      if (!part.bytesRead) break;
      filled += part.bytesRead;
    }
    if (filled !== entry.size) throw new Error("receipt changed while it was read");
    return validateReceipt(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, filled))));
  } finally {
    await file.close();
  }
}

export async function writeReceipt(filename: string, value: Receipt) {
  const payload = Buffer.from(JSON.stringify(validateReceipt(value)) + "\n");
  if (payload.length > FILE_LIMIT) throw new RangeError("receipt exceeds file limit");
  const target = resolve(filename);
  const scratch = resolve(dirname(target), "." + randomUUID() + ".receipt");
  const file = await open(scratch, "wx", 0o600);
  try {
    try {
      await file.writeFile(payload);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(scratch, target);
  } finally {
    await unlink(scratch);
  }
}
