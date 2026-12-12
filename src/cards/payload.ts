import { assertDocument, type Record } from "./records.js";

function common(row: Record, size: number) {
  const bytes = Buffer.alloc(6 + size);
  bytes.writeUInt16BE(row.id);
  bytes.writeUInt32BE(row.at, 2);
  return bytes;
}

function exact(bytes: Buffer, size: number) {
  if (bytes.length !== size) throw new RangeError("wrong record byte length");
}

export function toPayload(unchecked: Record, edition: 1 | 2) {
  const row = assertDocument(unchecked);
  switch (row.kind) {
    case "team": {
      const title = Buffer.from(row.label);
      const bytes = common(row, 2 + title.length);
      bytes[6] = row.group;
      bytes[7] = title.length;
      title.copy(bytes, 8);
      return bytes;
    }
    case "match": {
      const bytes = common(row, 7);
      bytes.writeUInt16BE(row.home, 6);
      bytes.writeUInt16BE(row.away, 8);
      bytes[10] = row.group;
      bytes[11] = row.court;
      bytes[12] = row.round;
      return bytes;
    }
    case "score": {
      const table = edition === 1 ? row.games.map(game => Buffer.from(game))
        : row.games.map(([a, b], i) => {
          const data = Buffer.alloc(2);
          data.writeUInt16BE((a << 9) | (b << 2) | i);
          return data;
        });
      const bytes = common(row, 4 + table.length * 2);
      bytes.writeUInt16BE(row.match, 6);
      bytes[8] = row.round;
      bytes[9] = row.games.length;
      table.forEach((pair, i) => pair.copy(bytes, 10 + i * 2));
      return bytes;
    }
    case "approval": {
      const bytes = common(row, 7);
      bytes.writeUInt16BE(row.match, 6);
      bytes.writeUInt16BE(row.score, 8);
      bytes.writeUInt16BE(row.referee, 10);
      bytes[12] = Number(row.approve);
      return bytes;
    }
    case "review": {
      const bytes = common(row, 5);
      bytes.writeUInt16BE(row.match, 6);
      bytes.writeUInt16BE(row.approval, 8);
      bytes[10] = Number(row.cleared);
      return bytes;
    }
  }
}

export function fromPayload(kind: Record["kind"], edition: 1 | 2, raw: Buffer): Record {
  if (raw.length < 6) throw new RangeError("incomplete record base");
  const id = raw.readUInt16BE();
  const at = raw.readUInt32BE(2);
  switch (kind) {
    case "team": {
      if (raw.length < 9) throw new RangeError("team title missing");
      exact(raw, 8 + raw[7]);
      const label = new TextDecoder("utf-8", { fatal: true }).decode(raw.subarray(8));
      return assertDocument({ kind, id, at, label, group: raw[6] });
    }
    case "match":
      exact(raw, 13);
      return assertDocument({ kind, id, at, home: raw.readUInt16BE(6), away: raw.readUInt16BE(8), group: raw[10], court: raw[11], round: raw[12] });
    case "score": {
      if (raw.length < 10) throw new RangeError("short score header");
      exact(raw, 10 + raw[9] * 2);
      const games: [number, number][] = [];
      for (let i = 0; i < raw[9]; i++) {
        const at = 10 + i * 2;
        if (edition === 1) games.push([raw[at], raw[at + 1]]);
        else {
          const bits = raw.readUInt16BE(at);
          if ((bits & 3) !== i) throw new RangeError("packed game ordinal differs");
          games.push([(bits >> 9) & 127, (bits >> 2) & 127]);
        }
      }
      return assertDocument({ kind, id, at, match: raw.readUInt16BE(6), round: raw[8], games });
    }
    case "approval":
      exact(raw, 13);
      if (raw[12] > 1) throw new RangeError("approval flag exceeds one bit");
      return assertDocument({ kind, id, at, match: raw.readUInt16BE(6), score: raw.readUInt16BE(8),
        referee: raw.readUInt16BE(10), approve: Boolean(raw[12]) });
    case "review":
      exact(raw, 11);
      if (raw[10] > 1) throw new RangeError("review flag exceeds one bit");
      return assertDocument({ kind, id, at, match: raw.readUInt16BE(6), approval: raw.readUInt16BE(8), cleared: Boolean(raw[10]) });
  }
}
