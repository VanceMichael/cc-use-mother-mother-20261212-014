import type { Team } from "../cards/records.js";
import type { Evidence } from "../intake/sources.js";
import { matchScope, Register } from "./register.js";
import { type Scoring, Signoff } from "./signoff.js";

export type MatchResult = {
  match: number;
  group: number;
  court: number;
  round: number;
  time: number;
  home: number;
  away: number;
  winner: number | null;
  evidence: Evidence[];
  state: Scoring["state"] | "unregistered";
  scoring: Scoring | null;
};
type Totals = {
  team: Team;
  played: number;
  won: number;
  lost: number;
  gamesFor: number;
  gamesAgainst: number;
  pointsFor: number;
  pointsAgainst: number;
  streak: number;
  longest: number;
};
export type Position = Totals & { rank: number; tied: boolean };
export type Table = { group: number; rows: Position[]; matches: MatchResult[]; open: number; qualifiers: number[]; contested: boolean };

export function fixtures(registry: Register) {
  const verified = new Signoff(registry);
  const lines: MatchResult[] = [];
  for (const item of registry.matches()) {
    const row = item.data;
    const scope = matchScope(registry, item);
    const scoring = scope && verified.verify(scope);
    const winner = scoring?.accepted ? (scoring.accepted.gameWins[0] > scoring.accepted.gameWins[1] ? row.home : row.away) : null;
    lines.push({ match: row.id, group: row.group, court: row.court, round: row.round, time: row.at,
      home: row.home, away: row.away, winner, state: scoring ? scoring.state : "unregistered",
      evidence: scoring?.accepted?.evidence ?? scope?.evidence ?? item.evidence, scoring });
  }
  return lines.sort((a, b) => a.time - b.time || a.round - b.round || a.match - b.match);
}

function newTotals(team: Team): Totals {
  return { team, played: 0, won: 0, lost: 0, gamesFor: 0, gamesAgainst: 0,
    pointsFor: 0, pointsAgainst: 0, streak: 0, longest: 0 };
}

function award(row: Totals, side: 0 | 1, result: NonNullable<Scoring["accepted"]>) {
  const next = side === 0 ? 1 : 0;
  row.played++;
  row.gamesFor += result.gameWins[side];
  row.gamesAgainst += result.gameWins[next];
  row.pointsFor += result.points[side];
  row.pointsAgainst += result.points[next];
  if (result.gameWins[side] > result.gameWins[next]) {
    row.won++;
    row.streak++;
    row.longest = Math.max(row.streak, row.longest);
  } else {
    row.lost++;
    row.streak = 0;
  }
}

function competitive(a: Totals, b: Totals) {
  return b.won - a.won || (b.gamesFor - b.gamesAgainst) - (a.gamesFor - a.gamesAgainst)
    || (b.pointsFor - b.pointsAgainst) - (a.pointsFor - a.pointsAgainst);
}

function positions(rows: Totals[]) {
  rows.sort((a, b) => competitive(a, b) || a.team.id - b.team.id);
  let rank = 0;
  return rows.map((item, i) => {
    if (i === 0 || competitive(rows[i - 1], item)) rank = i + 1;
    return { ...item, rank, tied: Boolean((i > 0 && !competitive(rows[i - 1], item))
      || (i + 1 < rows.length && !competitive(item, rows[i + 1]))) };
  });
}

export function tables(registry: Register) {
  const teams = new Map(registry.teams().map(({ data }) => [data.id, newTotals(data)]));
  const groups = new Map<number, MatchResult[]>();
  for (const item of teams.values()) groups.set(item.team.group, []);
  for (const line of fixtures(registry)) {
    const group = groups.get(line.group) ?? [];
    group.push(line);
    groups.set(line.group, group);
    if (!line.scoring?.accepted) {
      for (const side of [line.home, line.away]) {
        const total = teams.get(side);
        if (total && total.team.group === line.group) total.streak = 0;
      }
      continue;
    }
    award(teams.get(line.home)!, 0, line.scoring.accepted);
    award(teams.get(line.away)!, 1, line.scoring.accepted);
  }
  return [...groups].sort(([a], [b]) => a - b).map(([group, matches]): Table => {
    const rows = positions([...teams.values()].filter(x => x.team.group === group));
    const open = matches.filter(x => x.winner === null).length;
    const contested = rows.length > 2 && rows[1].rank === rows[2].rank;
    const qualifies = !open && matches.length && !contested && rows.length >= 2;
    return { group, rows, matches, open, contested, qualifiers: qualifies ? rows.slice(0, 2).map(x => x.team.id) : [] };
  });
}

export function honors(table: Table) {
  const byTeam = new Map<number, { wins: number; longest: number; advancement: boolean }>();
  for (const row of table.rows) {
    byTeam.set(row.team.id, { wins: row.won, longest: row.longest, advancement: table.qualifiers.includes(row.team.id) });
  }
  return [...byTeam].flatMap(([team, item]) => [
    ...Array.from({ length: item.wins }, (_, n) => ({ team, prize: "win", sequence: n + 1 })),
    ...(item.longest >= 3 ? [{ team, prize: "streak", sequence: item.longest }] : []),
    ...(item.advancement ? [{ team, prize: "advancement", sequence: 1 }] : []),
  ]);
}
