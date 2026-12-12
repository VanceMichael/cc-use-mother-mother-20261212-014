import { packCard, readCard } from "../cards/envelope.js";
import { id, number, type Record } from "../cards/records.js";
import { ingest, type Sources } from "./sources.js";

type Candidate = { value: Record; sources: string[]; appearances: number };

export function compareEditions(base: Buffer, compact: Buffer) {
  const left = readCard(base);
  const right = readCard(compact);
  if (!left.rows.length || !right.rows.length) return { eligible: false as const, left: left.issues, right: right.issues };
  const first = new Map(left.rows.map(x => [x.value.kind + ":" + x.value.id, x.value]));
  const second = new Map(right.rows.map(x => [x.value.kind + ":" + x.value.id, x.value]));
  const ids = [...new Set([...first.keys(), ...second.keys()])].sort();
  const changes = [];
  for (const identity of ids) {
    const a = first.get(identity);
    const b = second.get(identity);
    if (JSON.stringify(a) !== JSON.stringify(b)) changes.push({ identity, original: a ?? null, translated: b ?? null });
  }
  return { eligible: true as const, complete: !left.issues.length && !right.issues.length
      && first.size === left.rows.length && second.size === right.rows.length,
    edits: changes, size: { original: base.length, translated: compact.length }, left: left.issues, right: right.issues };
}

function candidates(input: Sources, card: number) {
  const records = new Map<string, Map<string, Candidate>>();
  for (const row of input.records) {
    if (row.card !== card) continue;
    const identity = row.value.kind + ":" + row.value.id;
    const variants = records.get(identity) ?? new Map<string, Candidate>();
    const key = JSON.stringify(row.value);
    const previous = variants.get(key) ?? { value: row.value, sources: [], appearances: 0 };
    previous.appearances++;
    if (!previous.sources.includes(row.source)) previous.sources.push(row.source);
    variants.set(key, previous);
    records.set(identity, variants);
  }
  return records;
}

export function transcribe(input: Sources, card: number, target: number, edition: 1 | 2) {
  id(card);
  id(target);
  number(edition, 1, 2, "edition");
  const rows: Record[] = [];
  const uncertain = [];
  const evidence = [];
  for (const [identity, possible] of candidates(input, card)) {
    if (possible.size !== 1) {
      uncertain.push({ identity, alternatives: [...possible.values()] });
      continue;
    }
    const row = possible.values().next().value!;
    rows.push(row.value);
    evidence.push({ identity, sources: row.sources, appearances: row.appearances });
  }
  const incomplete = input.files.filter(file => file.card === card && file.issues.length > 0);
  if (uncertain.length || incomplete.length || !rows.length) {
    return { accepted: false as const, uncertain, incomplete, evidence };
  }
  rows.sort((a, b) => a.at - b.at || a.id - b.id || a.kind.localeCompare(b.kind, "en"));
  const converted = packCard(target, edition, rows);
  return { accepted: true as const, converted, evidence, acceptedRows: rows.length };
}

export function compareReports(old: Buffer, fresh: Buffer) {
  const both = ingest([{ source: "past", bytes: old }, { source: "now", bytes: fresh }]);
  return { comparison: compareEditions(old, fresh), observed: both.files, totalBytes: both.physical };
}
