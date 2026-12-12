import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fingerprint, packCard, readCard, CARD_LIMIT } from "../src/cards/envelope.js";
import { readManifest, readSources, ingest, manifest } from "../src/intake/sources.js";
import { intakeSummary, copies, coverage } from "../src/intake/audit.js";
import { compareReports, transcribe } from "../src/intake/transcribe.js";
import { Register } from "../src/tournament/register.js";
import { fixtureCards, group } from "../examples/fixture.js";

test("both editions round trip all row shapes without shifting data", () => {
  const original = fixtureCards();
  const all = original.materials.flatMap(({ bytes }) => readCard(bytes).rows.map(row => row.value));
  const old = readCard(packCard(1, 1, all));
  const newEdition = readCard(packCard(2, 2, all));
  assert.equal(old.located, all.length);
  assert.equal(newEdition.declared, all.length);
  assert.deepEqual(old.rows.map(x => x.value), all);
  assert.deepEqual(newEdition.rows.map(x => x.value), all);
  assert.equal(old.rows.filter(x => x.value.kind === "score").length, 3);
  assert.deepEqual(old.issues, []);
  assert.deepEqual(newEdition.issues, []);
  assert.notEqual(old.rows.find(x => x.value.kind === "score")!.fingerprint, newEdition.rows.find(x => x.value.kind === "score")!.fingerprint);
});

test("every returned byte range checks against the original input", () => {
  const { ordinary } = fixtureCards();
  const decoded = readCard(ordinary);
  let cursor = 10;
  for (const record of decoded.rows) {
    assert.equal(record.offset, cursor);
    assert.equal(record.fingerprint, fingerprint(ordinary.subarray(record.offset, record.end)));
    assert.ok(record.end > record.offset);
    assert.equal(record.card, 7);
    assert.equal(record.edition, 1);
    cursor = record.end;
  }
  assert.equal(cursor, ordinary.length);
});

test("one independently located bad row is held without losing later rows", () => {
  const data = Buffer.from(fixtureCards().ordinary);
  const prior = readCard(data);
  const target = prior.rows[1];
  data[target.end - 1] ^= 1;
  const result = readCard(data);
  assert.equal(result.located, prior.located);
  assert.equal(result.rows.length, prior.rows.length - 1);
  assert.deepEqual(result.rows.map(x => x.value.id), [1, 3, 21, 22, 23]);
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].offset, target.offset);
  assert.equal(result.issues[0].end, target.end);
  assert.equal(result.issues[0].kind, "digest");
});

test("header mutations quarantine the card, while a length diagnostic keeps the prefix", () => {
  const { ordinary } = fixtureCards();
  const head = Buffer.from(ordinary);
  head[0] = 0;
  const quarantined = readCard(head);
  assert.equal(quarantined.card, null);
  assert.equal(quarantined.issues[0].kind, "header");
  assert.equal(quarantined.rows.length, 0);
  const index = Buffer.from(ordinary);
  const { offset } = readCard(index).rows[2];
  index.writeUInt16BE(65535, offset + 2);
  const damaged = readCard(index);
  assert.deepEqual(damaged.rows.map(x => x.value.id), [1, 2]);
  assert.equal(damaged.issues[0].kind, "index");
  assert.equal(damaged.issues[0].offset, offset);
});

test("the tail position cannot slide when a row is clipped", () => {
  const { packed } = fixtureCards();
  const original = readCard(packed);
  const last = original.rows.at(-1)!;
  const clipped = readCard(packed.subarray(0, last.end - 1));
  assert.equal(clipped.rows.length, original.rows.length - 1);
  assert.equal(clipped.issues[0].offset, last.offset);
  assert.equal(clipped.issues[0].end, last.end - 1);
  const extra = readCard(Buffer.concat([packed, Buffer.from([0])]));
  assert.equal(extra.rows.length, original.rows.length);
  assert.deepEqual(extra.issues.map(x => [x.kind, x.offset, x.end]), [["trailing", packed.length, packed.length + 1]]);
});

test("valid limits, malformed small headers, and invalid encodings are distinguishable", () => {
  assert.equal(readCard(Buffer.alloc(CARD_LIMIT + 1)).issues[0].kind, "header");
  assert.equal(readCard(Buffer.alloc(9)).declared, 0);
  assert.throws(() => packCard(0, 1, group), /identity/);
  assert.throws(() => packCard(1, 1, []), /count/);
  assert.throws(() => packCard(1, 1, [{ ...group[0], label: " \u0002 " }]), /displayable/);
  assert.throws(() => packCard(1, 1, [{ ...group[0], label: "星".repeat(100) }]), /displayable/);
  const unicode = { ...group[0], label: "晓风队" };
  assert.deepEqual(readCard(packCard(1, 2, [unicode])).rows[0].value, unicode);
});

test("intake is independent of manifest ordering and explains repeated physical cards", () => {
  const f = fixtureCards();
  const second = { source: "reprint", bytes: packCard(7, 2, group) };
  const a = ingest([...f.materials, second]);
  const b = ingest([second, ...f.materials.toReversed()]);
  assert.deepEqual(a, b);
  const report = intakeSummary(a);
  assert.deepEqual(report.repeatedCards, [{ card: 7, files: ["reprint", "roster"] }]);
  assert.equal(report.kindCounts.team, 6);
  assert.equal(report.kindCounts.score, 3);
  assert.equal(report.physical, f.ordinary.length + f.packed.length + second.bytes.length);
  const same = copies(a, "team", 1, 10);
  assert.equal(same.variants, 1);
  assert.equal(same.total, 2);
  assert.equal(same.observations[0].sources.length, 2);
  assert.deepEqual(coverage(new Register(a, 5), a).map(x => x.groups), [[], [], []]);
});

test("source manifest rejects duplicate identities and reads exact bounded ranges", async () => {
  const place = await mkdtemp(join(tmpdir(), "score-input-"));
  try {
    const filename = join(place, "card");
    const pointer = join(place, "index");
    const { ordinary } = fixtureCards();
    await writeFile(filename, ordinary);
    await writeFile(pointer, JSON.stringify([{ source: "source", path: filename }]));
    const ticket = await readManifest(pointer);
    const { state, find } = await readSources(ticket);
    const record = state.records[0];
    assert.equal(record.source, "source");
    assert.equal(fingerprint((await find(record))!), record.fingerprint);
    assert.equal(await find({ ...record, offset: 0 }), null);
    assert.equal(await find({ ...record, source: "unavailable" }), null);
    await appendFile(filename, Buffer.alloc(CARD_LIMIT));
    assert.equal(await find(record), null);
    await assert.rejects(readSources(ticket), /allowance/);
    assert.throws(() => manifest([ticket[0], ticket[0]]), /twice/);
    assert.throws(() => manifest([{ ...ticket[0], note: "extra" }]), /name and path/);
  } finally {
    await rm(place, { recursive: true, force: true });
  }
});

test("translation retains decoded facts and refuses ambiguous physical evidence", () => {
  const a = packCard(80, 1, group);
  const b = packCard(80, 2, group);
  const material = ingest([{ source: "a", bytes: a }, { source: "b", bytes: b }]);
  const result = transcribe(material, 80, 81, 2);
  assert.equal(result.accepted, true);
  if (!result.accepted) return;
  assert.equal(result.acceptedRows, 3);
  assert.deepEqual(result.evidence[0].sources, ["a", "b"]);
  assert.deepEqual(readCard(result.converted).rows.map(x => x.value), group);
  const comparison = compareReports(a, result.converted).comparison;
  assert.equal(comparison.eligible, true);
  if (comparison.eligible) assert.equal(comparison.edits.length, 0);
  const conflict = packCard(80, 2, [{ ...group[1], label: "Different" }]);
  const disputed = transcribe(ingest([{ source: "a", bytes: a }, { source: "b", bytes: conflict }]), 80, 81, 2);
  assert.equal(disputed.accepted, false);
  if (!disputed.accepted) assert.deepEqual(disputed.uncertain.map(x => x.identity), ["team:2"]);
});

test("a truncated known card cannot be exported as a complete new card", () => {
  const sample = packCard(9, 1, group);
  const intake = ingest([{ source: "intake", bytes: sample.subarray(0, -2) }]);
  const result = transcribe(intake, 9, 10, 2);
  assert.equal(result.accepted, false);
  if (!result.accepted) {
    assert.equal(result.incomplete.length, 1);
    assert.equal(result.evidence.length, 2);
  }
});
