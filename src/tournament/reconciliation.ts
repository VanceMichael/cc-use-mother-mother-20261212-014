import { id, number, TIME } from "../cards/records.js";
import type { Evidence, Sources } from "../intake/sources.js";
import { matchScope, Register } from "./register.js";
import { games, Signoff } from "./signoff.js";
import { tables } from "./standings.js";

type Issue = { kind: string; id: number; explanation: string; evidence: Evidence[] };

export function reviewDesk(input: Sources, at: number, limit: number) {
  number(limit, 1, 300, "finding limit");
  const register = new Register(input, at);
  const desk = new Signoff(register);
  const counts: { [name: string]: number } = {};
  const issues: Issue[] = [];
  function report(kind: string, id: number, explanation: string, evidence: Evidence[]) {
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (issues.length < limit) issues.push({ kind, id, explanation, evidence });
  }
  for (const item of register.conflicts) {
    report("collision", item.id, "incompatible copies of " + item.kind, item.copies.flatMap(x => x.evidence));
  }
  for (const item of register.matches()) {
    const scope = matchScope(register, item);
    if (!scope) {
      report("registration", item.data.id, "fixture has no eligible pair of teams", item.evidence);
      continue;
    }
    for (const reason of desk.verify(scope).diagnostics) {
      report("signoff", reason.item, reason.code, reason.evidence);
    }
  }
  for (const { data, evidence } of register.scores()) {
    const match = register.match(data.match);
    if (!match) report("orphan score", data.id, "score refers to a missing fixture", evidence);
    else if (data.round !== match.data.round) report("wrong round", data.id, "score round differs from fixture", evidence);
  }
  for (const { data, evidence } of register.approvals()) {
    const score = register.score(data.score);
    if (!score || score.data.match !== data.match) {
      report("orphan approval", data.id, "approval does not refer to an available score for this fixture", evidence);
    }
  }
  for (const { data, evidence } of register.reviews()) {
    const approval = register.approval(data.approval);
    if (!approval || approval.data.match !== data.match) {
      report("orphan review", data.id, "review cannot identify the approved record", evidence);
    }
  }
  for (const file of input.files) {
    for (const issue of file.issues) report("decode", file.card ?? 0, file.source + ": " + issue.detail, []);
  }
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  return { at, counts, omitted: total - issues.length, issues };
}

export function scoreHistory(input: Sources, matchId: number, at: number) {
  id(matchId);
  const store = new Register(input, at);
  const match = store.match(matchId);
  const related = store.scores().filter(row => row.data.match === matchId);
  const approvals = store.approvals().filter(row => row.data.match === matchId);
  const reviews = store.reviews().filter(row => row.data.match === matchId);
  const observed = related.map(({ data, evidence }) => ({
    score: data,
    validGames: games(data) !== null,
    approvals: approvals.filter(x => x.data.score === data.id).map(item => ({
      ...item,
      reviews: reviews.filter(x => x.data.approval === item.data.id),
    })),
    evidence,
  }));
  if (!match) return { found: false as const, match: matchId, observed };
  const scope = matchScope(store, match);
  return { found: true as const, fixture: match.data, observed,
    ruling: scope ? new Signoff(store).verify(scope) : null };
}

export function changeReport(input: Sources, earlier: number, later: number, group: number) {
  number(earlier, 0, TIME, "earlier review time");
  number(later, earlier, TIME, "later review time");
  number(group, 1, 10, "report group");
  const old = tables(new Register(input, earlier)).find(x => x.group === group);
  const current = tables(new Register(input, later)).find(x => x.group === group);
  const previous = new Map(old?.matches.map(row => [row.match, row]));
  const next = new Map(current?.matches.map(row => [row.match, row]));
  const changes = [];
  const matched = [...new Set([...previous.keys(), ...next.keys()])].sort((a, b) => a - b);
  for (const id of matched) {
    const past = previous.get(id);
    const present = next.get(id);
    const was = past?.scoring?.accepted?.score.id ?? null;
    const now = present?.scoring?.accepted?.score.id ?? null;
    if (was !== now || past?.state !== present?.state || past?.court !== present?.court) {
      changes.push({ match: id, was, now, before: past?.state ?? null, after: present?.state ?? null,
        oldCourt: past?.court ?? null, newCourt: present?.court ?? null, evidence: (present ?? past)!.evidence });
    }
  }
  return { group, earlier, later, changes, before: old?.qualifiers ?? [], after: current?.qualifiers ?? [] };
}
