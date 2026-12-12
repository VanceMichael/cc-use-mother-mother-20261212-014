import { number } from "../cards/records.js";
import type { Register } from "../tournament/register.js";
import { tables } from "../tournament/standings.js";
import { bytes, locations } from "./accounting.js";

export function qualification(index: Register, group: number, capacity: number) {
  number(group, 1, 10, "group");
  number(capacity, 1, 4 * 1024 * 1024, "qualification report allowance");
  const found = tables(index).find(row => row.group === group);
  if (!found) return { group, settled: false as const, reason: "no recorded group" };
  const candidates = found.rows.filter(row => row.rank <= 2);
  const pendingGames = found.matches.filter(row => row.winner === null).map(x => x.match);
  const teamEvidence = candidates.flatMap(row => index.team(row.team.id)?.evidence ?? []);
  const matchEvidence = found.matches.flatMap(row => row.evidence);
  const evidence = locations([...matchEvidence, ...teamEvidence]);
  const physicalBytes = bytes(evidence);
  if (physicalBytes > capacity) return { group, settled: false as const, reason: "proof outside allowance", physicalBytes };
  const proof = { physicalBytes, evidence, pendingGames };
  if (!found.qualifiers.length) {
    const reason = pendingGames.length ? "fixtures still unresolved" : found.contested
      ? "qualification boundary is tied" : "insufficient qualifying matches";
    return { group, settled: false as const, reason, candidates: candidates.map(row => row.team.id), ...proof };
  }
  return { group, settled: true as const, qualifiers: found.qualifiers, ...proof };
}
