import type { MatchResult, Table } from "../tournament/standings.js";
import { honors } from "../tournament/standings.js";
import type { Evidence } from "../intake/sources.js";

export const PROOF_LIMIT = 4 * 1024 * 1024;
const MAX_LOCATIONS = 20000;
const ALPHABET = /^[a-f0-9]{64}$/;
export function key(e: Evidence) {
  return [e.source, e.card, e.offset, e.end, e.fingerprint].join(":");
}
export function locations(items: Iterable<Evidence>) {
  const unique = new Map<string, Evidence>();
  for (const item of items) {
    unique.set(key(item), item);
    if (unique.size > MAX_LOCATIONS) throw new RangeError("report cites too many card rows");
  }
  return [...unique.values()].sort((a, b) => a.source.localeCompare(b.source, "en")
    || a.offset - b.offset || a.end - b.end || a.card - b.card || a.fingerprint.localeCompare(b.fingerprint, "en"));
}

export function bytes(items: readonly Evidence[]) {
  return items.reduce((total, item) => total + item.end - item.offset, 0);
}

export function proof(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > MAX_LOCATIONS) throw new RangeError("invalid proof location list");
  const found: Evidence[] = raw.map(v => {
    if (!v || typeof v !== "object" || Object.keys(v).length !== 6) throw new TypeError("invalid proof location");
    const { source, card, edition, offset, end, fingerprint } = v;
    if (typeof source !== "string" || !/^[a-zA-Z0-9_-]{1,48}$/.test(source) || !Number.isSafeInteger(card)
        || card < 1 || card > 65535 || (edition !== 1 && edition !== 2) || !Number.isSafeInteger(offset)
        || !Number.isSafeInteger(end) || offset < 10 || end <= offset || end > 2 * 1024 * 1024
        || typeof fingerprint !== "string" || !ALPHABET.test(fingerprint)) throw new RangeError("out-of-range proof");
    return { source, card, edition, offset, end, fingerprint };
  });
  if (bytes(found) > PROOF_LIMIT || JSON.stringify(found) !== JSON.stringify(locations(found))) {
    throw new RangeError("proof is out of order, duplicated or over allowance");
  }
  return found;
}

function publicMatch(item: MatchResult) {
  return { match: item.match, court: item.court, round: item.round, time: item.time,
    home: item.home, away: item.away, winner: item.winner, state: item.state,
    points: item.scoring?.accepted?.points ?? null, games: item.scoring?.accepted?.gameWins ?? null };
}

export function scoreboard(table: Table) {
  return {
    group: table.group,
    complete: table.matches.length > 0 && table.open === 0,
    contestants: table.rows.map(row => ({ team: row.team.id, name: row.team.label, rank: row.rank, tied: row.tied,
      played: row.played, wins: row.won, losses: row.lost, gamesFor: row.gamesFor, gamesAgainst: row.gamesAgainst,
      pointsFor: row.pointsFor, pointsAgainst: row.pointsAgainst })),
    matches: table.matches.map(publicMatch),
    qualifiers: table.qualifiers,
    contested: table.contested,
    rewards: honors(table),
  };
}

export function courtDisplay(table: Table, court: number) {
  const matches = table.matches.filter(item => item.court === court);
  const teams = new Set(matches.flatMap(item => [item.home, item.away]));
  return {
    court,
    group: table.group,
    players: table.rows.filter(item => teams.has(item.team.id)).map(item => ({ id: item.team.id, label: item.team.label })),
    matches: matches.map(publicMatch),
    awaiting: matches.filter(item => item.winner === null).map(item => item.match),
  };
}
