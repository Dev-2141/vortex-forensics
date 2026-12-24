import { sha256Hex } from './hash';

export interface CustodyEntry {
  seq: number;
  time: string; // ISO
  actor: string;
  action: string;
  detail: string;
  prevHash: string;
  hash: string;
}

export const GENESIS = '0'.repeat(64);

function payload(e: Omit<CustodyEntry, 'hash'>): string {
  // fixed key order so the same entry always hashes the same way
  return JSON.stringify([e.seq, e.time, e.actor, e.action, e.detail, e.prevHash]);
}

export async function appendEntry(
  log: CustodyEntry[],
  entry: { actor: string; action: string; detail: string; time?: string },
): Promise<CustodyEntry[]> {
  const prev = log[log.length - 1];
  const base = {
    seq: log.length + 1,
    time: entry.time ?? new Date().toISOString(),
    actor: entry.actor,
    action: entry.action,
    detail: entry.detail,
    prevHash: prev ? prev.hash : GENESIS,
  };
  const hash = await sha256Hex(payload(base));
  return [...log, { ...base, hash }];
}

export interface ChainCheck {
  seq: number;
  ok: boolean;
  reason?: string;
}

/** Recompute every link. Any edit to an old entry changes its hash and breaks every link after it. */
export async function verifyChain(log: CustodyEntry[]): Promise<ChainCheck[]> {
  const out: ChainCheck[] = [];
  let expectedPrev = GENESIS;
  let broken = false;
  for (const e of log) {
    const recomputed = await sha256Hex(payload(e));
    if (broken) { out.push({ seq: e.seq, ok: false, reason: 'Follows a broken link' }); continue; }
    if (e.prevHash !== expectedPrev) {
      broken = true;
      out.push({ seq: e.seq, ok: false, reason: 'Previous-hash does not match the entry before it' });
    } else if (recomputed !== e.hash) {
      broken = true;
      out.push({ seq: e.seq, ok: false, reason: 'Entry was edited after it was written' });
    } else {
      out.push({ seq: e.seq, ok: true });
    }
    expectedPrev = e.hash;
  }
  return out;
}
