import { pathToFileURL } from "node:url";
import { KINDS, type Record, TIME } from "./cards/records.js";
import { readManifest, readSources } from "./intake/sources.js";
import { copies, coverage, intakeSummary } from "./intake/audit.js";
import { Register } from "./tournament/register.js";
import { changeReport, reviewDesk, scoreHistory } from "./tournament/reconciliation.js";
import { tables } from "./tournament/standings.js";
import { matrix, runs } from "./tournament/streaks.js";
import { courtDisplay, scoreboard } from "./closing/accounting.js";
import { closeGroup, readReceipt, replayClosure, writeReceipt } from "./closing/archive.js";
import { dispatch, verifyMaterial } from "./closing/dispatch.js";

import { calendarClashes, courtCalendar, refereeQueue, teamCalendar } from "./tournament/calendar.js";
import { cardRequests, dependence, reconcileAppeal } from "./closing/appeals.js";
import { qualification } from "./closing/qualification.js";
import { transcribe } from "./intake/transcribe.js";
import { rewardLedger, rewardDelta, evidenceBudget } from "./closing/economy.js";
import { writeFile } from "node:fs/promises";

const syntax = new Map([
  ["intake", ""],
  ["coverage", "AT"],
  ["copies", "KIND ID LIMIT"],
  ["board", "AT GROUP"],
  ["court", "AT GROUP COURT"],
  ["review", "AT LIMIT"],
  ["history", "AT MATCH"],
  ["changes", "FROM AT GROUP"],
  ["matrix", "AT GROUP"],
  ["streaks", "AT GROUP MINIMUM"],
  ["seal", "AT GROUP RECEIPT"],
  ["replay", "RECEIPT"],
  ["dispatch", "AT GROUP COURT BYTES"],
  ["calendar", "AT COURT FROM UNTIL"],
  ["clashes", "AT FROM UNTIL"],
  ["team-schedule", "AT TEAM FROM UNTIL"],
  ["referee-queue", "AT FROM UNTIL LIMIT"],
  ["card-requests", "AT GROUP LIMIT"],
  ["dependence", "AT GROUP SOURCE"],
  ["qualification", "AT GROUP BYTES"],
  ["appeal", "AT GROUP MATCH SCORE CUTOFF BYTES"],
  ["transcribe", "AT CARD TARGET EDITION OUTPUT"],
  ["rewards", "AT WIN STREAK ADVANCEMENT"],
  ["reward-delta", "AT FROM WIN STREAK ADVANCEMENT"],
  ["evidence-budget", "AT GROUP BYTES"],
]);
const help = [...syntax].map(([name, args]) => "  " + name + " MANIFEST " + args).join("\n");

function integer(raw: string, name: string, max = TIME) {
  if (!/^[0-9]+$/.test(raw) || Number(raw) > max) throw new RangeError(name + " must be a bounded integer");
  return Number(raw);
}

export async function run(argv: string[]) {
  if (!argv.length || argv[0] === "--help") return { usage: help };
  const [name, manifest, ...args] = argv;
  const declaration = syntax.get(name);
  if (declaration === undefined || !manifest || args.length !== (declaration ? declaration.split(" ").length : 0)) {
    throw new RangeError("unknown command or wrong argument count\n" + help);
  }
  const input = await readSources(await readManifest(manifest));
  const { state } = input;
  if (name === "intake") return intakeSummary(state);
  if (name === "copies") {
    const kind = args[0] as Record["kind"];
    if (!KINDS.includes(kind)) throw new RangeError("unknown card record kind");
    return copies(state, kind, integer(args[1], "record ID"), integer(args[2], "limit"));
  }
  if (name === "replay") return replayClosure(state, await readReceipt(args[0]), input.find);
  if (name === "changes") {
    return changeReport(state, integer(args[0], "earlier time"), integer(args[1], "later time"), integer(args[2], "group", 10));
  }
  const at = integer(args[0], "observation time");
  if (name === "review") return reviewDesk(state, at, integer(args[1], "finding limit", 300));
  if (name === "history") return scoreHistory(state, integer(args[1], "match identity", 65_535), at);
  const register = new Register(state, at);
  if (name === "coverage") return coverage(register, state);
  if (name === "calendar") {
    return courtCalendar(register, integer(args[1], "court"), integer(args[2], "from"), integer(args[3], "until"));
  }
  if (name === "clashes") {
    return calendarClashes(register, integer(args[1], "from"), integer(args[2], "until"));
  }
  if (name === "team-schedule") {
    return teamCalendar(register, integer(args[1], "team"), integer(args[2], "from"), integer(args[3], "until"));
  }
  if (name === "referee-queue") {
    return refereeQueue(register, integer(args[1], "from"), integer(args[2], "until"), integer(args[3], "limit"));
  }
  if (name === "transcribe") {
    const edition = integer(args[3], "target edition", 2);
    if (edition !== 1 && edition !== 2) throw new RangeError("edition must be 1 or 2");
    const result = transcribe(state, integer(args[1], "card"), integer(args[2], "target"), edition);
    if (!result.accepted) return result;
    await writeFile(args[4], result.converted, { flag: "wx", mode: 0o600 });
    return { accepted: true, acceptedRows: result.acceptedRows, evidence: result.evidence };
  }
  if (name === "rewards" || name === "reward-delta") {
    const first = name === "reward-delta" ? 2 : 1;
    const rates = { win: integer(args[first], "win"), streak: integer(args[first + 1], "streak"),
      advancement: integer(args[first + 2], "advancement") };
    if (name === "rewards") return rewardLedger(register, rates);
    const past = integer(args[1], "previous time");
    return rewardDelta(new Register(state, past), register, rates);
  }
  const group = integer(args[1], "group", 10);
  if (!group) throw new RangeError("group begins at 1");
  if (name === "card-requests") return cardRequests(state, group, integer(args[2], "limit"));
  if (name === "dependence") return dependence(state, args[2], at, group);
  if (name === "evidence-budget") return evidenceBudget(register, group, integer(args[2], "allowance"));
  if (name === "qualification") return qualification(register, group, integer(args[2], "bytes"));
  if (name === "appeal") {
    const value = { group, match: integer(args[2], "match"), statedScore: integer(args[3], "score"),
      expectedCutoff: integer(args[4], "cutoff") };
    return reconcileAppeal(state, value, at, integer(args[5], "bytes"));
  }
  if (name === "matrix") return matrix(register, group);
  if (name === "streaks") return runs(register, group, integer(args[2], "streak length", 50));
  if (name === "seal") {
    const result = closeGroup(state, group, at);
    if (result.closed) await writeReceipt(args[2], result.receipt);
    return result;
  }
  if (name === "dispatch") {
    const result = await dispatch(register, [{ group, court: integer(args[2], "court", 40) }],
      integer(args[3], "dispatch budget"), input.find);
    return { ...result, materialVerified: result.sent.every(verifyMaterial) };
  }
  const found = tables(register).find(item => item.group === group);
  if (!found) return { available: false, reason: "group has no registered schedule" };
  if (name === "court") return courtDisplay(found, integer(args[2], "court", 40));
  return scoreboard(found);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "could not process score cards");
    process.exitCode = 1;
  });
}
