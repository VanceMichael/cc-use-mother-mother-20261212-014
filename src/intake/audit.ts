import type { Register } from "../tournament/register.js";
import type { Sources } from "./sources.js";
import { id, KINDS, number, type Record } from "../cards/records.js";

export function intakeSummary(sources: Sources) {
  const findings = new Map<string, number>();
  const cardFiles = new Map<number, string[]>();
  const counts: Partial<{ [K in Record["kind"]]: number }> = {};
  for (const { value } of sources.records) counts[value.kind] = (counts[value.kind] ?? 0) + 1;
  for (const file of sources.files) {
    if (file.card !== null) {
      const current = cardFiles.get(file.card) ?? [];
      current.push(file.source);
      cardFiles.set(file.card, current);
    }
    for (const issue of file.issues) findings.set(issue.kind, (findings.get(issue.kind) ?? 0) + 1);
  }
  return {
    physical: sources.physical,
    sourceCount: sources.files.length,
    kindCounts: counts,
    issues: Object.fromEntries(findings),
    repeatedCards: [...cardFiles].filter(([, files]) => files.length > 1).map(([card, files]) => ({ card, files })),
    files: sources.files.map(file => ({ ...file, usable: file.accepted > 0 })),
  };
}

export function copies(sources: Sources, kind: Record["kind"], identity: number, limit: number) {
  id(identity);
  number(limit, 1, 200, "copy report limit");
  if (!KINDS.includes(kind)) throw new RangeError("unknown record kind");
  const wanted = sources.records.filter(item => item.value.kind === kind && item.value.id === identity);
  const seen = new Map<string, { record: Record; sources: { source: string; start: number; end: number }[] }>();
  for (const item of wanted) {
    const key = JSON.stringify(item.value);
    const group = seen.get(key) ?? { record: item.value, sources: [] };
    if (group.sources.length < limit) {
      group.sources.push({ source: item.source, start: item.offset, end: item.end });
    }
    seen.set(key, group);
  }
  return { identity, kind, variants: seen.size, total: wanted.length, observations: [...seen.values()].slice(0, limit) };
}

export function coverage(register: Register, sources: Sources) {
  const usedFiles = new Set<string>();
  const associations = new Map<string, Set<number>>();
  const matchGroups = new Map(register.matches().map(row => [row.data.id, row.data.group]));
  for (const { source, value } of sources.records) {
    if (value.at > register.now) continue;
    const group = value.kind === "team" || value.kind === "match" ? value.group : matchGroups.get(value.match);
    if (group === undefined) continue;
    const found = associations.get(source) ?? new Set<number>();
    found.add(group);
    associations.set(source, found);
    usedFiles.add(source);
  }
  return sources.files.map(item => ({ source: item.source, usable: usedFiles.has(item.source), accepted: item.accepted,
    groups: [...(associations.get(item.source) ?? [])].sort((a, b) => a - b) }));
}
