import assert from "node:assert/strict";
import test from "node:test";
import { Register } from "../src/tournament/register.js";
import { replacement } from "../src/intake/repair-review.js";
import { evidenceBudget, rewardDelta, rewardLedger } from "../src/closing/economy.js";
import { bytes } from "../src/closing/accounting.js";
import { fixtureCards, review, tournament } from "../examples/fixture.js";

test("recovery compares the actual ranking impact of replacing a truncated score card", () => {
  const f = fixtureCards();
  const original = [{ source: "scores", bytes: f.packed.subarray(0, -3) }, f.materials[0]];
  const trial = replacement(original, f.materials[1], "scores", 8, 160);
  assert.equal(trial.valid, true);
  if (!trial.valid) return;
  assert.equal(trial.before.lost, 1);
  assert.deepEqual(trial.changes[0].prior, []);
  assert.deepEqual(trial.changes[0].next, [1, 2]);
  assert.deepEqual(trial.changes[0].fixtures, [{ match: 23, before: "open", after: "closed", oldWinner: null, winner: 1 }]);
  assert.equal(trial.bytes, f.ordinary.length + f.packed.length);
  const wrongEditionOfWrongCard = { source: "scores", bytes: f.ordinary };
  const hold = replacement(original, wrongEditionOfWrongCard, "scores", 8, 160);
  assert.equal(hold.valid, false);
  if (!hold.valid) assert.match(hold.reason, /same source/);
  const partial = replacement(original, original[0], "scores", 8, 160);
  assert.equal(partial.valid, false);
  if (!partial.valid) assert.match(partial.reason, /complete/);
});

test("reward ledger retains already paid wins and reserves awards for unconfirmed progression", () => {
  const f = fixtureCards();
  const at = new Register(tournament([review(f.v1, 400, false, 170)]), 180);
  const before = new Register(tournament(), 160);
  const rate = { win: 50, advancement: 200, streak: 600 };
  const first = rewardLedger(before, rate);
  assert.equal(first.total, 550);
  const lost = rewardDelta(before, at, rate);
  assert.equal(lost.net, -450);
  assert.equal(lost.withdrawn.filter(x => x.kind === "advancement").length, 2);
  assert.equal(lost.withdrawn.filter(x => x.kind === "win").length, 1);
  assert.deepEqual(lost.pending[0].matches, [f.first.id]);
  assert.deepEqual(lost.added, []);
  assert.throws(() => rewardDelta(at, before, rate), /predates/);
  assert.throws(() => rewardLedger(at, { ...rate, win: -1 }), /win rate/);
});

test("clerk allowance spends each physical row once in a combined request", () => {
  const before = new Register(tournament(), 160);
  const all = evidenceBudget(before, 1, 100000);
  assert.deepEqual(all.selected, [21, 22, 23]);
  assert.equal(all.spent, bytes(all.evidence));
  const tight = evidenceBudget(before, 1, all.spent - 1);
  assert.deepEqual(tight.selected, [21, 22]);
  assert.equal(tight.deferred[0].match, 23);
  assert.match(tight.deferred[0].reason, /outside allowance/);
  const open = evidenceBudget(new Register(tournament(), 135), 1, 100000);
  assert.deepEqual(open.deferred, [{ match: 23, reason: "decision pending", bytes: 0 }]);
  assert.equal(open.spent, tight.spent);
});
