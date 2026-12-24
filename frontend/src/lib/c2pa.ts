/**
 * C2PA content credentials reader (structure only).
 * Walks the JUMBF boxes, decodes the CBOR claim and action assertions and pulls
 * signer names out of the certificate chain. The signature and the hash bindings are
 * checked separately, with the C2PA SDK (c2paVerify.ts).
 */

export interface C2paAction {
  action: string;
  softwareAgent?: string;
  digitalSourceType?: string;
  when?: string;
  description?: string;
}

export interface C2paManifest {
  label: string;
  claimGenerator?: string;
  title?: string;
  format?: string;
  actions: C2paAction[];
  ingredients: string[];
  assertions: string[];
  signers: string[];
}

export interface C2paSummary {
  manifests: C2paManifest[];
  active?: C2paManifest;
  errors: string[];
}

interface Box { type: string; label?: string; children: Box[]; data?: Uint8Array }

const td = new TextDecoder();
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];

function parseBoxes(b: Uint8Array, depth = 0): Box[] {
  const out: Box[] = [];
  let o = 0;
  while (o + 8 <= b.length && depth < 12) {
    let len = u32(b, o);
    const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
    let head = 8;
    if (len === 1) { len = Number(new DataView(b.buffer, b.byteOffset + o + 8, 8).getBigUint64(0)); head = 16; }
    if (len === 0) len = b.length - o;
    if (len < head || o + len > b.length) break;
    const payload = b.subarray(o + head, o + len);
    if (type === 'jumb') {
      const kids = parseBoxes(payload, depth + 1);
      const desc = kids.find((k) => k.type === 'jumd');
      out.push({ type, label: desc?.label, children: kids.filter((k) => k !== desc) });
    } else if (type === 'jumd') {
      const toggles = payload[16];
      let label: string | undefined;
      if (toggles & 2) {
        const z = payload.indexOf(0, 17);
        label = td.decode(payload.subarray(17, z < 0 ? payload.length : z));
      }
      out.push({ type, label, children: [] });
    } else {
      out.push({ type, children: [], data: payload });
    }
    o += len;
  }
  return out;
}

/* ---------- minimal CBOR (RFC 8949) ---------- */
type Cbor = unknown;
function decodeCbor(b: Uint8Array): Cbor {
  let o = 0;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const len = (ai: number): number => {
    if (ai < 24) return ai;
    if (ai === 24) return b[o++];
    if (ai === 25) { const v = dv.getUint16(o); o += 2; return v; }
    if (ai === 26) { const v = dv.getUint32(o); o += 4; return v; }
    if (ai === 27) { const v = Number(dv.getBigUint64(o)); o += 8; return v; }
    return -1; // indefinite
  };
  const item = (depth: number): Cbor => {
    if (depth > 40 || o >= b.length) throw new Error('CBOR too deep or truncated');
    const ib = b[o++];
    const mt = ib >> 5;
    const ai = ib & 31;
    switch (mt) {
      case 0: return len(ai);
      case 1: return -1 - len(ai);
      case 2: case 3: {
        const n = len(ai);
        if (n < 0) { const parts: string[] = []; while (b[o] !== 0xff) parts.push(String(item(depth + 1))); o++; return parts.join(''); }
        const s = b.subarray(o, o + n); o += n;
        return mt === 3 ? td.decode(s) : s;
      }
      case 4: {
        const n = len(ai); const arr: Cbor[] = [];
        if (n < 0) { while (b[o] !== 0xff) arr.push(item(depth + 1)); o++; } else for (let i = 0; i < n; i++) arr.push(item(depth + 1));
        return arr;
      }
      case 5: {
        const n = len(ai); const m: Record<string, Cbor> = {};
        const one = () => { const k = item(depth + 1); m[String(k)] = item(depth + 1); };
        if (n < 0) { while (b[o] !== 0xff) one(); o++; } else for (let i = 0; i < n; i++) one();
        return m;
      }
      case 6: len(ai); return item(depth + 1);
      default: {
        if (ai === 20) return false; if (ai === 21) return true; if (ai === 22 || ai === 23) return null;
        if (ai === 25) { o += 2; return 0; }
        if (ai === 26) { const v = dv.getFloat32(o); o += 4; return v; }
        if (ai === 27) { const v = dv.getFloat64(o); o += 8; return v; }
        return null;
      }
    }
  };
  return item(0);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** Read organisation (O) and common name (CN) strings from DER certificates without a full ASN.1 parse. */
function certNames(b: Uint8Array): string[] {
  const names = new Set<string>();
  for (let i = 0; i + 6 < b.length; i++) {
    if (b[i] === 0x06 && b[i + 1] === 0x03 && b[i + 2] === 0x55 && b[i + 3] === 0x04 && (b[i + 4] === 0x0a || b[i + 4] === 0x03)) {
      const tag = b[i + 5];
      const n = b[i + 6];
      if ((tag === 0x0c || tag === 0x13 || tag === 0x16) && n > 0 && n < 128) names.add(td.decode(b.subarray(i + 7, i + 7 + n)));
    }
  }
  return [...names].slice(0, 6);
}

function findContent(box: Box): Uint8Array | undefined {
  return box.children.find((c) => c.type === 'cbor' || c.type === 'json')?.data;
}

export function readC2pa(jumbf: Uint8Array): C2paSummary {
  const res: C2paSummary = { manifests: [], errors: [] };
  let top: Box[];
  try { top = parseBoxes(jumbf); } catch (e) { return { manifests: [], errors: [(e as Error).message] }; }
  const store = top.find((b) => b.label === 'c2pa') ?? top[0];
  if (!store) return { manifests: [], errors: ['No JUMBF manifest store found'] };
  for (const m of store.children.filter((x) => x.type === 'jumb')) {
    const man: C2paManifest = { label: m.label ?? '(unlabelled)', actions: [], ingredients: [], assertions: [], signers: [] };
    for (const part of m.children) {
      try {
        if (part.label === 'c2pa.assertions') {
          for (const a of part.children) {
            if (!a.label) continue;
            man.assertions.push(a.label);
            const raw = findContent(a);
            if (!raw) continue;
            const isJson = a.children.some((c) => c.type === 'json');
            const val = (isJson ? JSON.parse(td.decode(raw)) : decodeCbor(raw)) as Record<string, unknown>;
            if (a.label.startsWith('c2pa.actions')) {
              const acts = (val?.actions as Record<string, unknown>[] | undefined) ?? [];
              for (const x of acts) {
                const sa = x.softwareAgent;
                man.actions.push({
                  action: String(x.action ?? ''),
                  softwareAgent: typeof sa === 'string' ? sa : str((sa as Record<string, unknown>)?.name),
                  digitalSourceType: str(x.digitalSourceType),
                  when: str(x.when),
                  description: str(x.description),
                });
              }
            } else if (a.label.startsWith('c2pa.ingredient')) {
              const t = str(val?.['dc:title']) ?? str(val?.title);
              if (t) man.ingredients.push(t);
            }
          }
        } else if (part.label?.startsWith('c2pa.claim')) {
          const raw = findContent(part);
          if (raw) {
            const val = decodeCbor(raw) as Record<string, unknown>;
            const info = val.claim_generator_info as Record<string, unknown>[] | Record<string, unknown> | undefined;
            const infoName = Array.isArray(info) ? info.map((x) => [x.name, x.version].filter(Boolean).join(' ')).join(', ') : info ? String(info.name ?? '') : undefined;
            man.claimGenerator = str(val.claim_generator) ?? infoName;
            man.title = str(val['dc:title']);
            man.format = str(val['dc:format']);
          }
        } else if (part.label === 'c2pa.signature') {
          const raw = part.children[0]?.data;
          if (raw) man.signers = certNames(raw);
        }
      } catch (e) {
        res.errors.push(`${part.label}: ${(e as Error).message}`);
      }
    }
    res.manifests.push(man);
  }
  res.active = res.manifests[res.manifests.length - 1];
  return res;
}
