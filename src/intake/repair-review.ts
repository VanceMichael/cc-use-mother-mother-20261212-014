import { readCard, type CardIssue } from "../cards/envelope.js";
import { id } from "../cards/records.js";
import { Register } from "../tournament/register.js";
import { tables } from "../tournament/standings.js";
import { ingest, type Sources } from "./sources.js";

type Incoming = { source: string; bytes: Buffer };
type Summary = { card: number | null; bytes: number; rows: number; lost: number; issues: CardIssue[] };

function details({ bytes }: Incoming): Summary {
  const report = readCard(bytes);
  return { card: report.card, bytes: report.bytes, rows: report.rows.length, lost: report.declared - report.rows.length,
    issues: report.issues };
}

function affected(before: Sources, after: Sources, now: number) {
  const a = tables(new Register(before, now));
  const b = tables(new Register(after, now));
  const changes = [];
  const groups = new Set([...a, ...b].map(row => row.group));
  for (const group of [...groups].sort((x, y) => x - y)) {
    const previous = a.find(row => row.group === group);
    const present = b.find(row => row.group === group);
    const first = new Map(previous?.matches.map(x => [x.match, x]));
    const second = new Map(present?.matches.map(x => [x.match, x]));
    const fixtures = [];
    for (const match of new Set([...first.keys(), ...second.keys()])) {
      const was = first.get(match);
      const now = second.get(match);
      if (was?.state === now?.state && was?.winner === now?.winner) continue;
      fixtures.push({ match, before: was?.state ?? null, after: now?.state ?? null,
        oldWinner: was?.winner ?? null, winner: now?.winner ?? null });
    }
    const prior = previous?.qualifiers ?? [];
    const next = present?.qualifiers ?? [];
    if (fixtures.length || prior.join(",") !== next.join(",")) changes.push({ group, fixtures, prior, next });
  }
  return changes;
}

export function replacement(existing: readonly Incoming[], proposed: Incoming, source: string, card: number, at: number) {
  id(card);
  const found = existing.find(item => item.source === source);
  if (!found || proposed.source !== source) throw new RangeError("replacement requires the same physical source identity");
  const before = details(found);
  const after = details(proposed);
  if (before.card !== card || after.card !== card) {
    return { valid: false as const, reason: "old and proposed cards do not identify the same source", before, after };
  }
  if (after.lost || after.issues.length || !after.rows) {
    return { valid: false as const, reason: "the proposed card is not a complete copy", before, after };
  }
  const original = ingest(existing);
  const trial = ingest(existing.map(item => item.source === source ? proposed : item));
  return { valid: true as const, before, after, bytes: trial.physical, changes: affected(original, trial, at) };
}
