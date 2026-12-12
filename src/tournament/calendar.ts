import { id, number, TIME } from "../cards/records.js";
import type { Evidence } from "../intake/sources.js";
import type { Register } from "./register.js";
import { fixtures, type MatchResult } from "./standings.js";

type TimeWindow = { start: number; end: number };
type Clash = { time: number; matches: number[]; half: "court" | "team"; identity: number; evidence: Evidence[] };

function window(start: number, end: number): TimeWindow {
  return { start: number(start, 0, TIME - 1, "window start"), end: number(end, start + 1, TIME, "window end") };
}

function cull(index: Register, start: number, end: number) {
  window(start, end);
  return fixtures(index).filter(item => item.time >= start && item.time < end);
}

export function courtCalendar(index: Register, court: number, start: number, end: number) {
  number(court, 1, 40, "court");
  const lineup = cull(index, start, end).filter(x => x.court === court);
  const totals = { closed: 0, open: 0, disputed: 0, unregistered: 0 };
  const byGroup = new Map<number, { group: number; matchIds: number[]; certified: number; pending: number }>();
  for (const row of lineup) {
    totals[row.state]++;
    const partition = byGroup.get(row.group) ?? { group: row.group, matchIds: [], certified: 0, pending: 0 };
    partition.matchIds.push(row.match);
    if (row.state === "closed") partition.certified++;
    else partition.pending++;
    byGroup.set(row.group, partition);
  }
  return { court, start, end, totals, groups: [...byGroup.values()].sort((a, b) => a.group - b.group), lineup };
}

function sameTime(list: MatchResult[], groups: Map<string, MatchResult[]>, key: (value: MatchResult) => string[]) {
  for (const item of list) {
    for (const label of key(item)) {
      const items = groups.get(label) ?? [];
      items.push(item);
      groups.set(label, items);
    }
  }
}

export function calendarClashes(index: Register, start: number, end: number) {
  const rows = cull(index, start, end);
  const buckets = new Map<string, MatchResult[]>();
  sameTime(rows, buckets, row => [
    [row.time, "court", row.court].join(":"),
    [row.time, "team", row.home].join(":"),
    [row.time, "team", row.away].join(":"),
  ]);
  const conflicts: Clash[] = [];
  for (const [key, matches] of buckets) {
    if (matches.length < 2) continue;
    const [time, half, identity] = key.split(":");
    conflicts.push({ time: Number(time), half: half as Clash["half"], identity: Number(identity),
      matches: matches.map(x => x.match), evidence: matches.flatMap(x => x.evidence) });
  }
  return { start, end, total: rows.length, conflicts };
}

export function teamCalendar(index: Register, team: number, start: number, end: number) {
  id(team);
  const found = index.team(team);
  if (!found) return { known: false as const, team, selected: [], disputed: [] };
  const schedule = cull(index, start, end).filter(x => x.home === team || x.away === team);
  const selected = schedule.filter(row => row.group === found.data.group && row.state !== "unregistered");
  return { known: true as const, team: found.data, selected,
    disputed: schedule.filter(row => !selected.includes(row)).map(row => row.match) };
}

export function refereeQueue(index: Register, start: number, end: number, maximum: number) {
  number(maximum, 1, 300, "referee queue length");
  const chosen = cull(index, start, end).filter(x => x.state !== "closed");
  const visible = chosen.slice(0, maximum).map(row => ({
    match: row.match,
    court: row.court,
    group: row.group,
    at: row.time,
    state: row.state,
    issues: row.scoring?.diagnostics ?? [],
  }));
  return { start, end, total: chosen.length, hidden: chosen.length - visible.length, visible };
}
