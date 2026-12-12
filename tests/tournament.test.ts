import assert from "node:assert/strict";
import test from "node:test";
import { packCard } from "../src/cards/envelope.js";
import { ingest } from "../src/intake/sources.js";
import { Register, matchScope } from "../src/tournament/register.js";
import { games, Signoff } from "../src/tournament/signoff.js";
import { tables, honors } from "../src/tournament/standings.js";
import { matrix, runs } from "../src/tournament/streaks.js";
import { calendarClashes, courtCalendar, refereeQueue, teamCalendar } from "../src/tournament/calendar.js";
import { changeReport, reviewDesk, scoreHistory } from "../src/tournament/reconciliation.js";
import { scoreboard } from "../src/closing/accounting.js";
import { fixture, fixtureCards, group, review, score, tournament, vote } from "../examples/fixture.js";

test("fixtures connect both courts and compare all of a group's teams", () => {
  const team = tables(new Register(tournament(), 160))[0];
  assert.deepEqual(team.qualifiers, [1, 2]);
  assert.deepEqual(team.rows.map(row => [row.team.id, row.played, row.won]), [[1, 2, 2], [2, 2, 1], [3, 2, 0]]);
  assert.deepEqual(team.matches.map(row => row.court), [2, 1, 1]);
  assert.equal(team.open, 0);
  const fees = honors(team);
  assert.equal(fees.filter(x => x.prize === "win").length, 3);
  assert.deepEqual(fees.filter(x => x.prize === "advancement").map(x => x.team), [1, 2]);
  const board = scoreboard(team);
  assert.equal(board.complete, true);
  assert.deepEqual(board.matches[1].games, [2, 1]);
});

test("a scheduled game appears before score and independent signoff are available", () => {
  const input = tournament();
  const base = fixtureCards();
  const time = base.s1.at;
  const before = tables(new Register(input, time))[0];
  const after = tables(new Register(input, time + 1))[0];
  assert.equal(before.matches[0].winner, null);
  assert.equal(before.matches[0].scoring?.diagnostics[0].code, "score awaits two independent approvals");
  assert.equal(after.matches[0].winner, 1);
  assert.equal(after.matches[0].scoring?.accepted?.referees.length, 2);
  assert.deepEqual(before.qualifiers, []);
  assert.deepEqual(changeReport(input, time, time + 1, 1).changes.map(x => [x.match, x.before, x.after]),
    [[21, "open", "closed"]]);
});

test("a later review suspends a referenced approval but a documented clearing restores it", () => {
  const f = fixtureCards();
  const stopped = review(f.v1, 400, false);
  const restored = review(f.v1, 401, true, stopped.at + 1);
  const state = tournament([stopped, restored]);
  const open = scoreHistory(state, f.first.id, stopped.at);
  const closed = scoreHistory(state, f.first.id, restored.at);
  assert.equal(open.found, true);
  assert.equal(closed.found, true);
  if (!open.found || !closed.found) return;
  assert.equal(open.ruling?.accepted, null);
  assert.equal(closed.ruling?.accepted?.score.id, f.s1.id);
  assert.equal(closed.observed[0].approvals[0].reviews.length, 2);
  assert.ok(closed.ruling?.accepted?.evidence.some(x => x.source === "supplement"));
});

test("simultaneous disagreement leaves both signed versions disputed", () => {
  const f = fixtureCards();
  const alternative = score(f.first, 84, [[17, 21], [19, 21]]);
  const all = tournament([alternative, vote(alternative, 700, 11), vote(alternative, 701, 12)]);
  const match = new Register(all, 160);
  const scope = matchScope(match, match.match(f.first.id)!);
  assert.ok(scope);
  const ruling = new Signoff(match).verify(scope);
  assert.equal(ruling.state, "disputed");
  assert.equal(ruling.accepted, null);
  assert.equal(ruling.diagnostics.at(-1)?.code, "two different cards have complete signoff");
  const result = tables(match)[0];
  assert.equal(result.open, 1);
  assert.deepEqual(result.qualifiers, []);
});

test("one referee repeated does not meet quorum; two opposite latest votes leave the score unconfirmed", () => {
  const f = fixtureCards();
  const choice = vote(f.s1, 800, 11, false, f.v1.at);
  const state = tournament([choice]);
  const registry = new Register(state, 160);
  const match = registry.match(f.first.id)!;
  const result = new Signoff(registry).verify(matchScope(registry, match)!);
  assert.equal(result.state, "open");
  assert.ok(result.diagnostics.some(item => item.item === 11 && item.code.includes("conflicted")));
  const all = ingest([{ source: "one", bytes: packCard(1, 1, [...group, f.first, f.s1, f.v1, { ...f.v1, id: 888 }]) }]);
  assert.equal(tables(new Register(all, 160))[0].matches[0].winner, null);
});

test("results reject draws, shorts, superfluous third games and accept a third deciding game", () => {
  const f = fixtureCards();
  assert.equal(games({ ...f.s1, games: [[21, 21], [21, 10]] }), null);
  assert.equal(games({ ...f.s1, games: [[21, 20], [21, 10]] }), null);
  assert.equal(games({ ...f.s1, games: [[20, 10], [21, 10]] }), null);
  assert.equal(games({ ...f.s1, games: [[21, 10], [21, 10], [16, 3]] }), null);
  assert.deepEqual(games({ ...f.s1, games: [[30, 29], [10, 21], [15, 2]] }),
    { wins: [2, 1], points: [55, 52] });
});

test("team report associates actual registration rather than a score from a different group", () => {
  const f = fixtureCards();
  const forged = { ...f.second, id: 900, group: 2 };
  const included = tournament([forged]);
  const registry = new Register(included, 160);
  assert.equal(matchScope(registry, registry.match(900)!), null);
  const result = teamCalendar(registry, 2, 100, 150);
  assert.equal(result.known, true);
  assert.deepEqual(result.selected.map(x => x.match), [21, 22]);
  assert.deepEqual(result.disputed, [900]);
  const stats = courtCalendar(registry, 1, 100, 150);
  assert.equal(stats.totals.unregistered, 1);
  assert.equal(stats.totals.closed, 2);
});

test("clashing court schedules and unresolved matches can be reviewed independently", () => {
  const f = fixtureCards();
  const sameCourt = fixture(90, 4, 2, 3, 2, f.first.at);
  const at = new Register(tournament([sameCourt]), 160);
  const clashes = calendarClashes(at, 100, 150);
  assert.equal(clashes.total, 4);
  assert.deepEqual(clashes.conflicts.map(row => [row.half, row.identity, row.matches]),
    [["court", 2, [21, 90]], ["team", 2, [21, 90]]]);
  const waiting = refereeQueue(at, 110, 111, 1);
  assert.equal(waiting.total, 1);
  assert.equal(waiting.visible[0].match, 90);
  assert.throws(() => refereeQueue(at, 111, 111, 1), /window/);
});

test("schedule order separates confirmed consecutive wins from a chain interrupted by an open match", () => {
  const clean = new Register(tournament(), 160);
  assert.deepEqual(runs(clean, 1, 2).map(item => item.fixtures), [[21, 23]]);
  const fixtureInBetween = fixture(90, 4, 1, 2, 2, 125);
  const noisy = new Register(tournament([fixtureInBetween]), 160);
  assert.deepEqual(runs(noisy, 1, 2), []);
  const values = matrix(noisy, 1);
  assert.deepEqual(values[0], { sides: [1, 2], wins: [1, 0], pending: 1, matches: [21, 90] });
  assert.equal(tables(noisy)[0].rows[0].longest, 1);
});

test("diagnostic limit leaves accurate totals and explains unrelated evidence", () => {
  const f = fixtureCards();
  const orphan = { ...f.s2, id: 900, match: 999 };
  const uncertain = tournament([orphan, { ...f.v1, id: 901, score: 700 },
    { ...group[0], label: "Parallel" }, review({ ...f.v1, id: 999 }, 902, false)]);
  const short = reviewDesk(uncertain, 160, 1);
  const full = reviewDesk(uncertain, 160, 30);
  assert.deepEqual(short.counts, full.counts);
  assert.equal(short.issues.length, 1);
  assert.equal(short.omitted, full.issues.length - 1);
  assert.equal(full.counts["orphan score"], 1);
  assert.equal(full.counts["orphan approval"], 1);
  assert.equal(full.counts["orphan review"], 1);
});
