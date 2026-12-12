type Tagged = { id: number; at: number };
export type Team = Tagged & { kind: "team"; group: number; label: string };
export type Match = Tagged & { kind: "match"; group: number; home: number; away: number; court: number; round: number };
export type Score = Tagged & { kind: "score"; match: number; round: number; games: [number, number][] };
export type Approval = Tagged & { kind: "approval"; match: number; score: number; referee: number; approve: boolean };
export type Review = Tagged & { kind: "review"; match: number; approval: number; cleared: boolean };
export type Record = Team | Match | Score | Approval | Review;
export const KINDS = ["team", "match", "score", "approval", "review"] as const;
export const TIME = 4_000_000_000;
export const ID_LIMIT = 65535;

export function number(raw: unknown, lower: number, upper: number, field: string) {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < lower || raw > upper) {
    throw new RangeError("invalid " + field);
  }
  return raw;
}

export function id(raw: unknown) {
  return number(raw, 1, ID_LIMIT, "record identity");
}

function boundedGames(raw: unknown): [number, number][] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 3) throw new RangeError("invalid game count");
  return raw.map(round => {
    if (!Array.isArray(round) || round.length !== 2) throw new RangeError("game needs both scores");
    return [number(round[0], 0, 99, "home points"), number(round[1], 0, 99, "away points")];
  });
}

export function assertDocument(doc: Record): Record {
  id(doc.id);
  number(doc.at, 0, TIME, "event time");
  switch (doc.kind) {
    case "team":
      number(doc.group, 1, 10, "team group");
      if (typeof doc.label !== "string" || !doc.label.trim() || Buffer.byteLength(doc.label) > 200 || /[\p{Cc}]/u.test(doc.label)) {
        throw new RangeError("team name not displayable");
      }
      return doc;
    case "match":
      number(doc.group, 1, 10, "match group");
      id(doc.home);
      id(doc.away);
      if (doc.home === doc.away) throw new RangeError("match home and away cannot be the same");
      number(doc.court, 1, 40, "court");
      number(doc.round, 1, 160, "local round");
      return doc;
    case "score":
      id(doc.match);
      number(doc.round, 1, 160, "score round");
      return { ...doc, games: boundedGames(doc.games) };
    case "approval":
      id(doc.match);
      id(doc.score);
      id(doc.referee);
      if (typeof doc.approve !== "boolean") throw new RangeError("invalid approval flag");
      return doc;
    case "review":
      id(doc.match);
      id(doc.approval);
      if (typeof doc.cleared !== "boolean") throw new RangeError("invalid review flag");
      return doc;
  }
}
