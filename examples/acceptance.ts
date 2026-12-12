import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fixtureCards } from "./fixture.js";
import { run } from "../src/main.js";

const sample = fixtureCards();
const home = await mkdtemp(join(tmpdir(), "court-desk-"));
try {
  const manifest = join(home, "intake.json");
  const roster = join(home, "roster.ctv");
  const scores = join(home, "scores.ctv");
  const receipt = join(home, "receipt.json");
  await writeFile(roster, sample.ordinary);
  await writeFile(scores, sample.packed.subarray(0, -3));
  await writeFile(manifest, JSON.stringify([{ source: "roster", path: roster }, { source: "scores", path: scores }]));
  const partial = await run(["board", manifest, "160", "1"]);
  assert.ok(partial && "qualifiers" in partial && Array.isArray(partial.qualifiers));
  assert.deepEqual(partial.qualifiers, []);
  const desk = await run(["review", manifest, "160", "30"]);
  assert.ok(desk && "counts" in desk && "decode" in desk.counts);
  await writeFile(scores, sample.packed);
  const sealed = await run(["seal", manifest, "160", "1", receipt]);
  assert.ok(sealed && "closed" in sealed && sealed.closed);
  if (sealed.closed) assert.deepEqual(sealed.board.qualifiers, [1, 2]);
  const result = await run(["replay", manifest, receipt]);
  assert.ok(result && "ok" in result && result.ok);
  const shipping = await run(["dispatch", manifest, "160", "1", "1", "1000"]);
  assert.ok(shipping && "sent" in shipping && shipping.sent.length === 1 && shipping.materialVerified);
  console.log(JSON.stringify({ initiallyUnresolved: partial.qualifiers.length === 0,
    certified: sealed.closed && sealed.board.qualifiers, replayable: result.ok, bytes: shipping.physicalBytes }));
} finally {
  await rm(home, { recursive: true, force: true });
}
