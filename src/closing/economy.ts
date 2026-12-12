import { number } from "../cards/records.js";
import type { Register } from "../tournament/register.js";
import { fixtures, honors, tables, type MatchResult } from "../tournament/standings.js";
import { bytes, locations } from "./accounting.js";
import type { Evidence } from "../intake/sources.js";

type Fee = { kind: string; team: number; group: number; sequence: number; amount: number };
type Rates = { win: number; streak: number; advancement: number };

export function rates(raw: unknown): Rates {
  if (!raw || typeof raw !== "object" || !("win" in raw) || !("streak" in raw) || !("advancement" in raw)) {
    throw new RangeError("reward schedule requires three rates");
  }
  return { win: number(raw.win, 0, 100000, "win rate"), streak: number(raw.streak, 0, 100000, "streak rate"),
    advancement: number(raw.advancement, 0, 100000, "advancement rate") };
}

export function rewardLedger(register: Register, raw: unknown) {
  const schedule = rates(raw);
  const report: Fee[] = [];
  const pending: { group: number; matches: number[]; tied: boolean }[] = [];
  for (const table of tables(register)) {
    for (const reward of honors(table)) {
      report.push({ group: table.group, team: reward.team, kind: reward.prize, sequence: reward.sequence,
        amount: schedule[reward.prize as keyof Rates] });
    }
    if (!table.qualifiers.length) {
      pending.push({ group: table.group, matches: table.matches.filter(row => row.winner === null).map(row => row.match),
        tied: table.contested });
    }
  }
  return { at: register.now, total: report.reduce((sum, line) => sum + line.amount, 0), report, pending };
}

export function rewardDelta(previous: Register, current: Register, raw: unknown) {
  if (current.now < previous.now) throw new RangeError("end of reward interval predates beginning");
  const a = rewardLedger(previous, raw);
  const b = rewardLedger(current, raw);
  const identity = (x: Fee) => [x.group, x.team, x.kind, x.sequence].join("-");
  const first = new Set(a.report.map(identity));
  const second = new Set(b.report.map(identity));
  return { earlier: previous.now, later: current.now, added: b.report.filter(item => !first.has(identity(item))),
    withdrawn: a.report.filter(item => !second.has(identity(item))), net: b.total - a.total, pending: b.pending };
}

function rank(a: MatchResult, b: MatchResult) {
  return a.time - b.time || a.round - b.round || a.match - b.match;
}

export function evidenceBudget(register: Register, group: number, allowance: number) {
  number(group, 1, 10, "group");
  number(allowance, 1, 4 * 1024 * 1024, "clerk evidence allowance");
  const matches = fixtures(register).filter(item => item.group === group).sort(rank);
  const selected: number[] = [];
  const deferred: { match: number; reason: string; bytes: number }[] = [];
  let spent = 0;
  let chosen: Evidence[] = [];
  for (const match of matches) {
    if (!match.scoring?.accepted) {
      deferred.push({ match: match.match, reason: "decision pending", bytes: 0 });
      continue;
    }
    const next = locations([...chosen, ...match.evidence]);
    const nextBytes = bytes(next);
    if (nextBytes > allowance) {
      deferred.push({ match: match.match, reason: "evidence outside allowance", bytes: nextBytes - spent });
      continue;
    }
    selected.push(match.match);
    chosen = next;
    spent = nextBytes;
  }
  return { at: register.now, group, allowance, spent, selected, deferred, evidence: chosen };
}
