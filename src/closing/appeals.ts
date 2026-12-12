import { id, number, TIME } from "../cards/records.js";
import type { Evidence, Sources } from "../intake/sources.js";
import { Register } from "../tournament/register.js";
import { fixtures, tables } from "../tournament/standings.js";
import { bytes, locations, scoreboard } from "./accounting.js";

type ReviewRequest = { group: number; match: number; statedScore: number; expectedCutoff: number };

function parse(raw: unknown): ReviewRequest {
  if (!raw || typeof raw !== "object" || Object.keys(raw).length !== 4 || !("group" in raw)
      || !("match" in raw) || !("statedScore" in raw) || !("expectedCutoff" in raw)) {
    throw new RangeError("appeal is missing group, fixture, recorded score and date");
  }
  return { group: number(raw.group, 1, 10, "appeal group"), match: id(raw.match),
    statedScore: id(raw.statedScore), expectedCutoff: number(raw.expectedCutoff, 0, TIME, "published decision time") };
}

export function reconcileAppeal(input: Sources, raw: unknown, now: number, capacity: number) {
  const request = parse(raw);
  number(now, request.expectedCutoff, TIME, "review date");
  number(capacity, 1, 2 * 1024 * 1024, "appeal evidence bytes");
  const historical = new Register(input, request.expectedCutoff);
  const original = fixtures(historical).find(item => item.match === request.match && item.group === request.group);
  if (!original?.scoring?.accepted || original.scoring.accepted.score.id !== request.statedScore) {
    return { recorded: false as const, current: null, evidence: [],
      cause: "the supplied score did not have a recorded decision in this group at that date" };
  }
  const current = new Register(input, now);
  const table = tables(current).find(x => x.group === request.group);
  const match = table?.matches.find(fixture => fixture.match === request.match);
  const originalMaterial = locations(original.evidence);
  const latestMaterial = locations(match?.evidence ?? []);
  const total = locations([...originalMaterial, ...latestMaterial]);
  if (bytes(total) > capacity) {
    return { recorded: true as const, current: null, evidence: [],
      cause: "appeal file cannot include all evidence under its byte allowance", required: bytes(total) };
  }
  return {
    recorded: true as const,
    current: match?.scoring?.accepted?.score.id ?? null,
    evidence: total,
    archived: original.scoring.accepted.score.id,
    before: original.state,
    after: match?.state ?? "missing",
    required: bytes(total),
    standings: table ? scoreboard(table) : null,
  };
}

export function cardRequests(input: Sources, group: number, maximum: number) {
  number(group, 1, 10, "request group");
  number(maximum, 1, 300, "maximum returned requests");
  const register = new Register(input, TIME);
  const candidates = tables(register).find(row => row.group === group);
  const pending = candidates?.matches.filter(item => item.state !== "closed") ?? [];
  const priority = { disputed: 0, unregistered: 1, open: 2, closed: 3 };
  const returned = [...pending].sort((a, b) => priority[a.state] - priority[b.state] || a.time - b.time)
    .slice(0, maximum)
    .map(item => ({ time: item.time, court: item.court, match: item.match, kind: item.state,
      recordCheck: item.scoring?.diagnostics.map(detail => detail.code) ?? [] }));
  return { group, returned, remaining: pending.length - returned.length };
}

export function withoutMaterial(sources: Sources, blocked: Evidence[]) {
  const excluded = new Map<string, Set<number>>();
  for (const site of blocked) {
    const offsets = excluded.get(site.source) ?? new Set<number>();
    offsets.add(site.offset);
    excluded.set(site.source, offsets);
  }
  return {
    ...sources,
    records: sources.records.filter(item => !excluded.get(item.source)?.has(item.offset)),
  };
}

export function dependence(input: Sources, source: string, at: number, group: number) {
  const original = tables(new Register(input, at)).find(item => item.group === group);
  const subset = { ...input, records: input.records.filter(item => item.source !== source) };
  const alternative = tables(new Register(subset, at)).find(item => item.group === group);
  const index = new Map(alternative?.matches.map(row => [row.match, row]));
  const affected = original?.matches.flatMap(row => {
    const recalculated = index.get(row.match);
    return row.state === recalculated?.state && row.winner === recalculated?.winner
      ? [] : [{ match: row.match, before: row.state, after: recalculated?.state ?? "missing",
        previousWinner: row.winner, currentWinner: recalculated?.winner ?? null }];
  }) ?? [];
  return { source, group, at, affected, originalQualifiers: original?.qualifiers ?? [], resultingQualifiers: alternative?.qualifiers ?? [] };
}
