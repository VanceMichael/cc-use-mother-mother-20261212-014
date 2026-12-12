import { createHash } from "node:crypto";
import { fromPayload, toPayload } from "./payload.js";
import { KINDS, id, number, type Record as CardRow } from "./records.js";

export const CARD_LIMIT = 2 * 1024 * 1024;
const MAX_ROWS = 4096;
const HEADER = 10;
const FRAME = 8;
const MAGIC = Buffer.from("CTV");
export type CardIssue = {
  offset: number;
  end: number;
  kind: "header" | "index" | "digest" | "record" | "trailing";
  detail: string;
};
export type CardRecord = {
  edition: 1 | 2;
  card: number;
  offset: number;
  end: number;
  fingerprint: string;
  value: CardRow;
};

export function fingerprint(value: Uint8Array) {
  return createHash("sha256").update(value).digest("hex");
}

function checksum(bytes: Buffer, payload?: Buffer) {
  const hash = createHash("sha256").update(bytes);
  if (payload) hash.update(payload);
  return hash.digest().readUInt32BE();
}

export function packCard(card: number, edition: 1 | 2, records: readonly CardRow[]) {
  id(card);
  number(edition, 1, 2, "card edition");
  number(records.length, 1, MAX_ROWS, "card row count");
  const header = Buffer.alloc(HEADER);
  MAGIC.copy(header);
  header[3] = edition;
  header.writeUInt16BE(card, 4);
  header.writeUInt16BE(records.length, 6);
  header.writeUInt16BE(checksum(header.subarray(0, 8)) & 65535, 8);
  const parts: Buffer[] = [header];
  let total = HEADER;
  for (const value of records) {
    const kind = KINDS.indexOf(value.kind);
    if (kind < 0) throw new RangeError("unknown record kind");
    const payload = toPayload(value, edition);
    const frame = Buffer.alloc(FRAME);
    frame[0] = kind + 1;
    frame.writeUInt16BE(payload.length, 2);
    frame.writeUInt32BE(checksum(frame.subarray(0, 4), payload), 4);
    total += frame.length + payload.length;
    if (total > CARD_LIMIT) throw new RangeError("card exceeds byte allowance");
    parts.push(frame, payload);
  }
  return Buffer.concat(parts, total);
}

export function readCard(bytes: Buffer) {
  const rows: CardRecord[] = [];
  const issues: CardIssue[] = [];
  let located = 0;
  let card: number | null = null;
  let edition: 1 | 2 | null = null;
  let declared = 0;
  const bad = (kind: CardIssue["kind"], offset: number, end: number, detail: string) => {
    issues.push({ kind, offset, end, detail });
  };
  const finish = () => ({ card, edition, declared, located, rows, issues, bytes: bytes.length });
  if (bytes.length < HEADER || bytes.length > CARD_LIMIT) {
    bad("header", 0, bytes.length, "card length outside the readable range");
    return finish();
  }
  if (!bytes.subarray(0, 3).equals(MAGIC) || (bytes[3] !== 1 && bytes[3] !== 2)
      || bytes.readUInt16BE(8) !== (checksum(bytes.subarray(0, 8)) & 65535)) {
    bad("header", 0, HEADER, "card signature or edition could not be verified");
    return finish();
  }
  edition = bytes[3];
  card = bytes.readUInt16BE(4);
  declared = bytes.readUInt16BE(6);
  if (card < 1 || declared < 1 || declared > MAX_ROWS) {
    bad("header", 4, 8, "invalid card identity or row count");
    return finish();
  }
  let offset = HEADER;
  for (let index = 0; index < declared; index++) {
    const start = offset;
    if (offset + FRAME > bytes.length) {
      bad("index", offset, bytes.length, "row header cut short");
      return finish();
    }
    const length = bytes.readUInt16BE(offset + 2);
    const startPayload = offset + FRAME;
    const end = startPayload + length;
    if (length < 6 || length > 208 || end > bytes.length) {
      bad("index", offset, bytes.length, "next row boundary cannot be recovered");
      return finish();
    }
    offset = end;
    located++;
    const payload = bytes.subarray(startPayload, end);
    if (checksum(bytes.subarray(start, start + 4), payload) !== bytes.readUInt32BE(start + 4)) {
      bad("digest", start, end, "row contents fail checksum");
      continue;
    }
    const kind = KINDS[bytes[start] - 1];
    if (!kind || bytes[start + 1] !== 0) {
      bad("record", start, end, "row tag or reserved byte is invalid");
      continue;
    }
    try {
      const value = fromPayload(kind, edition, payload);
      rows.push({ value, card, edition, offset: start, end, fingerprint: fingerprint(bytes.subarray(start, end)) });
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
      bad("record", start, end, error.message);
    }
  }
  if (offset < bytes.length) bad("trailing", offset, bytes.length, "extra bytes after declared rows");
  return finish();
}
