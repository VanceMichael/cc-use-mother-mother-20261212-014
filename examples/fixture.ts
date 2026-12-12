import type { Approval, Match, Record, Review, Score, Team } from "../src/cards/records.js";
import { packCard } from "../src/cards/envelope.js";
import { ingest } from "../src/intake/sources.js";

export const group = [
  { kind: "team", id: 1, at: 10, group: 1, label: "Silver River" },
  { kind: "team", id: 2, at: 10, group: 1, label: "Spring Lane" },
  { kind: "team", id: 3, at: 10, group: 1, label: "Cloud Dock" },
] satisfies Team[];

export function fixture(id: number, round: number, home: number, away: number, court = 1, at = 100 + round * 10): Match {
  return { kind: "match", id, at, group: 1, home, away, court, round };
}

export function score(base: Match, id: number, games: Score["games"] = [[21, 17], [23, 21]]): Score {
  return { kind: "score", id, at: base.at + 5, match: base.id, round: base.round, games };
}

export function vote(result: Score, id: number, referee: number, approve = true, at = result.at + 1): Approval {
  return { kind: "approval", id, at, match: result.match, score: result.id, referee, approve };
}

export function review(initial: Approval, id: number, cleared: boolean, at = initial.at + 10): Review {
  return { kind: "review", id, at, match: initial.match, approval: initial.id, cleared };
}

export function fixtureCards() {
  const first = fixture(21, 1, 1, 2, 2);
  const second = fixture(22, 2, 2, 3);
  const third = fixture(23, 3, 1, 3);
  const s1 = score(first, 60);
  const s2 = score(second, 61, [[19, 21], [21, 10], [15, 10]]);
  const s3 = score(third, 62);
  const v1 = vote(s1, 100, 11);
  const v2 = vote(s2, 110, 11);
  const v3 = vote(s3, 120, 11);
  const decisions = [v1, vote(s1, 101, 12), v2, vote(s2, 111, 12), v3, vote(s3, 121, 12)];
  const ordinary = packCard(7, 1, [...group, first, second, third]);
  const packed = packCard(8, 2, [s1, s2, s3, ...decisions]);
  const materials = [{ source: "roster", bytes: ordinary }, { source: "scores", bytes: packed }];
  return { first, second, third, s1, s2, s3, v1, v2, v3, decisions, ordinary, packed, materials };
}

export function tournament(extra: Record[] = []) {
  const base = fixtureCards();
  return ingest(extra.length ? [...base.materials, { source: "supplement", bytes: packCard(9, 1, extra) }] : base.materials);
}

export function serve(sources: { source: string; bytes: Buffer }[]) {
  return async ({ source, offset, end }: { source: string; offset: number; end: number }) => {
    const file = sources.find(x => x.source === source);
    return file ? file.bytes.subarray(offset, end) : null;
  };
}
