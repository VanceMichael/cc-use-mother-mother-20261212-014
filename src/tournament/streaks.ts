import { number } from "../cards/records.js";
import { Register } from "./register.js";
import { fixtures } from "./standings.js";
import type { Evidence } from "../intake/sources.js";

type Chain = { team: number; length: number; fixtures: number[]; start: number; end: number; evidence: Evidence[] };

export function runs(register: Register, group: number, minimum: number) {
  number(group, 1, 10, "streak group");
  number(minimum, 2, 50, "streak length");
  const known = new Map<number, Chain>();
  const spans: Chain[] = [];
  function finalize(team: number) {
    const prior = known.get(team);
    if (prior && prior.length >= minimum) spans.push(prior);
    known.delete(team);
  }
  for (const round of fixtures(register).filter(item => item.group === group)) {
    if (round.winner === null) {
      finalize(round.home);
      finalize(round.away);
      continue;
    }
    const loser = round.winner === round.home ? round.away : round.home;
    finalize(loser);
    const current = known.get(round.winner) ?? {
      team: round.winner, length: 0, fixtures: [], start: round.time, end: round.time, evidence: [],
    };
    current.length++;
    current.end = round.time;
    current.fixtures.push(round.match);
    current.evidence.push(...round.evidence);
    known.set(round.winner, current);
  }
  for (const team of known.keys()) finalize(team);
  return spans.sort((a, b) => b.length - a.length || a.start - b.start || a.team - b.team);
}

export function matrix(register: Register, group: number) {
  number(group, 1, 10, "matrix group");
  const eligible = new Set(register.teams().filter(x => x.data.group === group).map(x => x.data.id));
  const pairs = new Map<string, { sides: [number, number]; wins: [number, number]; pending: number; matches: number[] }>();
  for (const fixture of fixtures(register)) {
    if (fixture.group !== group || !eligible.has(fixture.home) || !eligible.has(fixture.away)) continue;
    const sides: [number, number] = fixture.home < fixture.away
      ? [fixture.home, fixture.away] : [fixture.away, fixture.home];
    const key = sides.join("-");
    const row = pairs.get(key) ?? { sides, wins: [0, 0], pending: 0, matches: [] };
    row.matches.push(fixture.match);
    if (fixture.winner === null) row.pending++;
    else row.wins[fixture.winner === sides[0] ? 0 : 1]++;
    pairs.set(key, row);
  }
  return [...pairs.values()].sort((a, b) => a.sides[0] - b.sides[0] || a.sides[1] - b.sides[1]);
}
