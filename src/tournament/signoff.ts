import { type Approval, type Review, type Score } from "../cards/records.js";
import { type Evidence } from "../intake/sources.js";
import { type MatchScope, Register, type Verified } from "./register.js";

type Judgment = { code: string; item: number; evidence: Evidence[] };
type Accepted = { score: Score; referees: number[]; gameWins: [number, number]; points: [number, number]; evidence: Evidence[] };
export type Scoring = {
  match: number;
  state: "closed" | "open" | "disputed";
  accepted: Accepted | null;
  diagnostics: Judgment[];
};
const QUORUM = 2;

export function games(row: Score) {
  const wins: [number, number] = [0, 0];
  const points: [number, number] = [0, 0];
  for (let round = 0; round < row.games.length; round++) {
    const [a, b] = row.games[round];
    if (a === b || Math.max(a, b) < (round === 2 ? 15 : 21)) return null;
    if (Math.abs(a - b) < 2 && Math.max(a, b) < 30) return null;
    if (Math.max(...wins) === 2) return null;
    wins[a > b ? 0 : 1]++;
    points[0] += a;
    points[1] += b;
  }
  return Math.max(...wins) === 2 ? { wins, points } : null;
}

function byMatch<T extends Score | Approval | Review>(items: Verified<T>[]) {
  const grouped = new Map<number, Verified<T>[]>();
  for (const item of items) {
    const list = grouped.get(item.data.match) ?? [];
    list.push(item);
    grouped.set(item.data.match, list);
  }
  return grouped;
}

export class Signoff {
  private readonly scores;
  private readonly approvals;
  private readonly reviews;

  constructor(register: Register) {
    this.scores = byMatch(register.scores());
    this.approvals = byMatch(register.approvals());
    this.reviews = byMatch(register.reviews());
  }

  verify(scope: MatchScope): Scoring {
    const match = scope.match.id;
    const diagnostics: Judgment[] = [];
    const approvals = this.approvals.get(match) ?? [];
    const reviews = this.reviews.get(match) ?? [];
    const suspended = new Set<number>();
    const interventions = new Map<number, Verified<Review>[]>();
    for (const { data, evidence } of reviews) {
      const original = approvals.find(x => x.data.id === data.approval);
      if (!original || original.data.at > data.at) {
        diagnostics.push({ code: "review lacks earlier approval", item: data.id, evidence });
      } else {
        const list = interventions.get(data.approval) ?? [];
        list.push({ data, evidence });
        interventions.set(data.approval, list);
      }
    }
    const reviewEvidence = new Map<number, Evidence[]>();
    for (const [approval, list] of interventions) {
      const time = Math.max(...list.map(x => x.data.at));
      const current = list.filter(x => x.data.at === time);
      if (current.some(x => !x.data.cleared)) suspended.add(approval);
      reviewEvidence.set(approval, current.flatMap(x => x.evidence));
    }
    const candidates: Accepted[] = [];
    for (const { data, evidence } of this.scores.get(match) ?? []) {
      const result = data.round === scope.match.round && data.at >= scope.match.at ? games(data) : null;
      if (!result) {
        diagnostics.push({ code: "score does not follow match contract", item: data.id, evidence });
        continue;
      }
      const votes = new Map<number, Verified<Approval>[]>();
      for (const cert of approvals) {
        if (cert.data.score !== data.id || suspended.has(cert.data.id)) continue;
        if (cert.data.at < data.at) {
          diagnostics.push({ code: "approval predates score", item: cert.data.id, evidence: cert.evidence });
          continue;
        }
        const history = votes.get(cert.data.referee) ?? [];
        history.push(cert);
        votes.set(cert.data.referee, history);
      }
      const eligible = [];
      for (const [referee, history] of votes) {
        const max = Math.max(...history.map(x => x.data.at));
        const newest = history.filter(x => x.data.at === max);
        const choices = new Set(newest.map(x => x.data.approve));
        if (choices.size > 1 || choices.has(false)) {
          diagnostics.push({ code: "referee approval missing or conflicted", item: referee,
            evidence: newest.flatMap(x => [...x.evidence, ...(reviewEvidence.get(x.data.id) ?? [])]) });
        } else {
          eligible.push({ referee, evidence: newest.flatMap(x => [...x.evidence, ...(reviewEvidence.get(x.data.id) ?? [])]) });
        }
      }
      if (eligible.length < QUORUM) {
        diagnostics.push({ code: "score awaits two independent approvals", item: data.id, evidence });
        continue;
      }
      candidates.push({ score: data, referees: eligible.map(x => x.referee).sort((a, b) => a - b),
        gameWins: result.wins, points: result.points, evidence: [...scope.evidence, ...evidence, ...eligible.flatMap(x => x.evidence)] });
    }
    if (candidates.length > 1) {
      diagnostics.push({ code: "two different cards have complete signoff", item: match,
        evidence: candidates.flatMap(x => x.evidence) });
    }
    const accepted = candidates.length === 1 ? candidates[0] : null;
    return { match, state: accepted ? "closed" : candidates.length ? "disputed" : "open", accepted, diagnostics };
  }
}
