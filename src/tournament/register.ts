import { type Record, type Team, type Match, type Score, type Approval, type Review, number, TIME } from "../cards/records.js";
import { type Observation, type Sources, type Evidence, sourceLocation } from "../intake/sources.js";

export type Verified<T> = { data: T; evidence: Evidence[] };
type Kind = Record["kind"];
const allKinds: Kind[] = ["team", "match", "score", "approval", "review"];
type Collections = {
  team: Map<number, Verified<Team>>;
  match: Map<number, Verified<Match>>;
  score: Map<number, Verified<Score>>;
  approval: Map<number, Verified<Approval>>;
  review: Map<number, Verified<Review>>;
};
export type Conflict = { kind: Kind; id: number; copies: { at: number; evidence: Evidence[] }[] };

export class Register {
  private readonly items: Collections = {
    team: new Map(),
    match: new Map(),
    score: new Map(),
    approval: new Map(),
    review: new Map(),
  };
  readonly conflicts: Conflict[] = [];
  readonly observed: number;

  constructor(input: Sources, readonly now: number) {
    number(now, 0, TIME, "register time");
    this.observed = input.records.length;
    const raw = new Map<Kind, Map<number, Map<string, { row: Observation; evidence: Evidence[] }>>>();
    for (const kind of allKinds) raw.set(kind, new Map());
    for (const item of input.records) {
      if (item.value.at > now) continue;
      const ids = raw.get(item.value.kind)!;
      const versions = ids.get(item.value.id) ?? new Map();
      const key = JSON.stringify(item.value);
      const row = versions.get(key) ?? { row: item, evidence: [] };
      row.evidence.push(sourceLocation(item));
      versions.set(key, row);
      ids.set(item.value.id, versions);
    }
    for (const [kind, ids] of raw) {
      for (const [id, versions] of [...ids].sort(([a], [b]) => a - b)) {
        const copies = [...versions.values()];
        if (copies.length !== 1) {
          this.conflicts.push({ kind, id, copies: copies.map(x => ({ at: x.row.value.at, evidence: x.evidence })) });
        } else {
          this.add(copies[0].row.value, copies[0].evidence);
        }
      }
    }
  }

  private add(data: Record, evidence: Evidence[]) {
    switch (data.kind) {
      case "team": this.items.team.set(data.id, { data, evidence }); break;
      case "match": this.items.match.set(data.id, { data, evidence }); break;
      case "score": this.items.score.set(data.id, { data, evidence }); break;
      case "approval": this.items.approval.set(data.id, { data, evidence }); break;
      case "review": this.items.review.set(data.id, { data, evidence }); break;
    }
  }

  team(who: number) { return this.items.team.get(who); }
  match(which: number) { return this.items.match.get(which); }
  score(which: number) { return this.items.score.get(which); }
  approval(which: number) { return this.items.approval.get(which); }
  teams() { return [...this.items.team.values()]; }
  matches() { return [...this.items.match.values()]; }
  scores() { return [...this.items.score.values()]; }
  approvals() { return [...this.items.approval.values()]; }
  reviews() { return [...this.items.review.values()]; }
}

export type MatchScope = {
  match: Match;
  sides: [Team, Team];
  evidence: Evidence[];
};

export function matchScope(view: Register, match: Verified<Match>) {
  const [home, away] = [view.team(match.data.home), view.team(match.data.away)];
  if (!home || !away || home.data.group !== match.data.group || away.data.group !== match.data.group
      || home.data.at > match.data.at || away.data.at > match.data.at) return null;
  return { match: match.data, sides: [home.data, away.data],
    evidence: [...match.evidence, ...home.evidence, ...away.evidence] } satisfies MatchScope;
}
