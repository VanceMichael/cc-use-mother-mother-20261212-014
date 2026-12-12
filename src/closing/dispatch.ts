import { number } from "../cards/records.js";
import { fingerprint } from "../cards/envelope.js";
import type { Evidence } from "../intake/sources.js";
import type { Register } from "../tournament/register.js";
import { tables } from "../tournament/standings.js";
import { bytes, courtDisplay, locations, PROOF_LIMIT } from "./accounting.js";

type Request = { court: number; group: number };
type Material = Evidence & { contents: string };
type Delivery = { court: number; groups: ReturnType<typeof courtDisplay>[]; material: Material[]; physicalBytes: number };
export type Dispatch = {
  allowance: number;
  sent: Delivery[];
  rejected: (Request & { reason: string })[];
  physicalBytes: number;
};
type Read = (item: Evidence) => Promise<Buffer | null>;

export function orders(raw: unknown): Request[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 60) throw new RangeError("court dispatch list outside limits");
  const seen = new Set<string>();
  return raw.map(row => {
    if (!row || typeof row !== "object" || Object.keys(row).length !== 2) {
      throw new TypeError("court dispatch requires group and court identities");
    }
    const court = number(row.court, 1, 40, "court");
    const group = number(row.group, 1, 10, "dispatch group");
    const identity = court + ":" + group;
    if (seen.has(identity)) throw new RangeError("same group requested twice for court");
    seen.add(identity);
    return { court, group };
  });
}

function same(a: Evidence, b: Evidence) {
  return a.source === b.source && a.offset === b.offset && a.end === b.end && a.fingerprint === b.fingerprint && a.card === b.card;
}

export async function dispatch(register: Register, requests: Request[], allowance: number, read: Read): Promise<Dispatch> {
  number(allowance, 1, PROOF_LIMIT, "dispatch allowance");
  const standings = new Map(tables(register).map(table => [table.group, table]));
  const sent = new Map<number, Delivery>();
  const rejected: Dispatch["rejected"] = [];
  let physicalBytes = 0;
  for (const request of orders(requests)) {
    const { court, group } = request;
    const table = standings.get(group);
    const matches = table?.matches.filter(item => item.court === court) ?? [];
    if (!table || !matches.length || matches.some(item => !item.scoring?.accepted)) {
      rejected.push({ ...request, reason: "court has no confirmed full schedule for group" });
      continue;
    }
    const entry: Delivery = sent.get(court) ?? { court, groups: [], material: [], physicalBytes: 0 };
    const items = locations(matches.flatMap(row => row.evidence)).filter(item => !entry.material.some(prev => same(item, prev)));
    const needed = bytes(items);
    if (physicalBytes + needed > allowance) {
      rejected.push({ ...request, reason: "remaining bytes do not cover a complete group" });
      continue;
    }
    const material: Material[] = [];
    let readable = true;
    for (const item of items) {
      const binary = await read(item);
      if (!binary || binary.length !== item.end - item.offset || fingerprint(binary) !== item.fingerprint) {
        readable = false;
        break;
      }
      material.push({ ...item, contents: binary.toString("base64") });
    }
    if (!readable) {
      rejected.push({ ...request, reason: "original evidence cannot be restored" });
      continue;
    }
    entry.groups.push(courtDisplay(table, court));
    entry.material.push(...material);
    entry.physicalBytes += needed;
    physicalBytes += needed;
    sent.set(court, entry);
  }
  return { allowance, sent: [...sent.values()], rejected, physicalBytes };
}

export function verifyMaterial(delivery: Delivery) {
  if (delivery.physicalBytes !== bytes(delivery.material) || delivery.physicalBytes > PROOF_LIMIT
      || locations(delivery.material).length !== delivery.material.length) return false;
  for (const material of delivery.material) {
    if (material.contents.length !== Math.ceil((material.end - material.offset) / 3) * 4) return false;
    const binary = Buffer.from(material.contents, "base64");
    if (binary.length !== material.end - material.offset || binary.toString("base64") !== material.contents
        || fingerprint(binary) !== material.fingerprint) return false;
  }
  return true;
}
