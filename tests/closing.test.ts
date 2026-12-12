import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packCard } from "../src/cards/envelope.js";
import { ingest } from "../src/intake/sources.js";
import { Register } from "../src/tournament/register.js";
import { closeGroup, readReceipt, replayClosure, validateReceipt, writeReceipt } from "../src/closing/archive.js";
import { cardRequests, reconcileAppeal, dependence } from "../src/closing/appeals.js";
import { dispatch, orders, verifyMaterial } from "../src/closing/dispatch.js";
import { qualification } from "../src/closing/qualification.js";
import { bytes, locations, proof } from "../src/closing/accounting.js";
import { run } from "../src/main.js";
import { fixtureCards, review, serve, tournament } from "../examples/fixture.js";

test("receipt verifies its exact closure and original card locations", async () => {
  const f = fixtureCards();
  const at = 160;
  const state = tournament();
  const stamped = closeGroup(state, 1, at);
  assert.equal(stamped.closed, true);
  if (!stamped.closed) return;
  const fixed = validateReceipt(stamped.receipt);
  assert.equal(fixed.time, at);
  assert.equal(fixed.group, 1);
  assert.equal(fixed.evidence.length, 15);
  assert.ok(fixed.evidence.some(x => x.edition === 1));
  assert.ok(fixed.evidence.some(x => x.edition === 2));
  const recovered = await replayClosure(state, fixed, serve(f.materials));
  assert.equal(recovered.ok, true);
  if (recovered.ok) assert.deepEqual(recovered.board, stamped.board);
  const absent = await replayClosure(state, fixed, serve(f.materials.slice(0, 1)));
  assert.equal(absent.ok, false);
  if (!absent.ok) assert.match(absent.cause, /referenced card/);
});

test("post-closure corrective evidence does not change what was closed at the earlier time", async () => {
  const f = fixtureCards();
  const state = tournament();
  const original = closeGroup(state, 1, 160);
  assert.equal(original.closed, true);
  if (!original.closed) return;
  const pending = review(f.v1, 400, false, 170);
  const withReview = tournament([pending]);
  assert.equal(closeGroup(withReview, 1, 175).closed, false);
  const old = await replayClosure(withReview, original.receipt, serve(f.materials));
  assert.equal(old.ok, true);
  const earlier = await replayClosure(tournament([review(f.v1, 400, false, 154)]),
    original.receipt, serve(f.materials));
  assert.equal(earlier.ok, false);
  if (!earlier.ok) assert.match(earlier.cause, /recorded time/);
});

test("one-byte allowance checks preserve complete court results and exact proof", async () => {
  const f = fixtureCards();
  const state = new Register(tournament(), 160);
  const requested = [{ group: 1, court: 1 }, { group: 1, court: 2 }];
  const complete = await dispatch(state, requested, 100000, serve(f.materials));
  assert.equal(complete.sent.length, 2);
  assert.equal(complete.rejected.length, 0);
  assert.deepEqual(complete.sent.map(x => x.groups[0].matches.length), [2, 1]);
  assert.ok(complete.sent.every(verifyMaterial));
  assert.equal(complete.physicalBytes, complete.sent.reduce((sum, value) => sum + value.physicalBytes, 0));
  const outside = await dispatch(state, requested, complete.physicalBytes - 1, serve(f.materials));
  assert.deepEqual(outside.sent.map(x => x.court), [1]);
  assert.equal(outside.rejected[0].court, 2);
  assert.equal(outside.physicalBytes, outside.sent[0].physicalBytes);
  const invalid = structuredClone(complete.sent[0]);
  invalid.material[0].contents += "A";
  assert.equal(verifyMaterial(invalid), false);
});

test("a missing physical source withholds a complete handoff without billing its bytes", async () => {
  const f = fixtureCards();
  const state = new Register(tournament(), 160);
  const report = await dispatch(state, [{ group: 1, court: 1 }], 10000, serve([f.materials[0]]));
  assert.deepEqual(report.sent, []);
  assert.equal(report.physicalBytes, 0);
  assert.match(report.rejected[0].reason, /original evidence/);
  assert.throws(() => orders([{ group: 1, court: 1 }, { group: 1, court: 1 }]), /twice/);
  assert.throws(() => orders([{ group: 1, court: 41 }]), /court/);
});

test("qualification separates insufficient evidence capacity from genuine unresolved fixtures", () => {
  const stable = new Register(tournament(), 160);
  const result = qualification(stable, 1, 10000);
  assert.equal(result.settled, true);
  if (!result.settled) return;
  assert.deepEqual(result.qualifiers, [1, 2]);
  assert.equal(result.physicalBytes, bytes(result.evidence));
  const tight = qualification(stable, 1, result.physicalBytes - 1);
  assert.equal(tight.settled, false);
  if (!tight.settled) assert.equal(tight.reason, "proof outside allowance");
  const unfinished = qualification(new Register(tournament(), 135), 1, 10000);
  assert.equal(unfinished.settled, false);
  if ("pendingGames" in unfinished) assert.deepEqual(unfinished.pendingGames, [23]);
});

test("proof lists keep separate physical editions and reject noncanonical duplicates", () => {
  const current = closeGroup(tournament(), 1, 160);
  assert.equal(current.closed, true);
  if (!current.closed) return;
  const first = current.receipt.evidence[0];
  const oldAndDuplicate = [...current.receipt.evidence, first];
  assert.deepEqual(locations(oldAndDuplicate), current.receipt.evidence);
  assert.throws(() => proof(oldAndDuplicate), /duplicated/);
  assert.throws(() => proof(current.receipt.evidence.toReversed()), /out of order/);
  assert.throws(() => validateReceipt({ ...current.receipt, time: 300 }), /inconsistent/);
});

test("appeal explains when a legitimately archived score is no longer confirmed", () => {
  const f = fixtureCards();
  const paused = review(f.v1, 400, false, 170);
  const input = tournament([paused]);
  const ticket = { group: 1, match: f.first.id, statedScore: f.s1.id, expectedCutoff: 160 };
  const result = reconcileAppeal(input, ticket, 180, 10000);
  assert.equal(result.recorded, true);
  if ("archived" in result) {
    assert.equal(result.archived, 60);
    assert.equal(result.current, null);
    assert.equal(result.before, "closed");
    assert.equal(result.after, "open");
  }
  const unrelated = reconcileAppeal(input, { ...ticket, statedScore: 99 }, 180, 10000);
  assert.equal(unrelated.recorded, false);
  const limited = reconcileAppeal(input, ticket, 180, 1);
  if ("cause" in limited) assert.match(limited.cause!, /allowance/);
  const waiting = cardRequests(input, 1, 1);
  assert.equal(waiting.returned[0].match, 21);
  assert.equal(waiting.returned[0].kind, "open");
});

test("dependence counts an input only if it changes the actual published result", () => {
  const f = fixtureCards();
  const withCopies = ingest([...f.materials, { source: "one-copy", bytes: packCard(52, 1, [f.s1]) }]);
  const optional = dependence(withCopies, "one-copy", 160, 1);
  assert.deepEqual(optional.affected, []);
  assert.deepEqual(optional.resultingQualifiers, [1, 2]);
  const required = dependence(withCopies, "scores", 160, 1);
  assert.equal(required.affected.length, 3);
  assert.ok(required.affected.every(item => item.previousWinner !== null && item.currentWinner === null));
  assert.deepEqual(required.resultingQualifiers, []);
});

test("command-line sealing writes one file and rejects a concurrent overwrite", async () => {
  const f = fixtureCards();
  const folder = await mkdtemp(join(tmpdir(), "score-closure-"));
  try {
    const manifest = join(folder, "manifest.json");
    const receiptName = join(folder, "receipt.json");
    const indexes = [];
    for (const source of f.materials) {
      const path = join(folder, source.source + ".bin");
      await writeFile(path, source.bytes);
      indexes.push({ source: source.source, path });
    }
    await writeFile(manifest, JSON.stringify(indexes));
    const packed = closeGroup(tournament(), 1, 160);
    assert.equal(packed.closed, true);
    if (!packed.closed) return;
    const [first, second] = await Promise.allSettled([
      writeReceipt(receiptName, packed.receipt),
      writeReceipt(receiptName, packed.receipt),
    ]);
    assert.equal([first, second].filter(x => x.status === "fulfilled").length, 1);
    const previous = await readFile(receiptName, "utf8");
    assert.deepEqual(await readReceipt(receiptName), packed.receipt);
    await assert.rejects(run(["seal", manifest, "160", "1", receiptName]), /EEXIST/);
    assert.equal(await readFile(receiptName, "utf8"), previous);
    const replay = await run(["replay", manifest, receiptName]);
    assert.ok(replay && "ok" in replay && replay.ok);
    assert.ok((await readdir(folder)).every(x => !x.endsWith(".receipt")));
    await assert.rejects(run(["board", manifest, "160", "0"]), /begins at 1/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
