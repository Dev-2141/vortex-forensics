/**
 * Report signing with ECDSA P-256 (SHA-256) via Web Crypto.
 *
 * Each browser makes its own key pair the first time it signs and keeps it in localStorage. An
 * analyst or lab can replace it with their own key (import a JWK file) and back it up (export).
 * Every signed report carries the public key it was signed with, so anyone can check the report
 * later, in any browser, without the private key: verifySignedReport() does that, and the
 * fingerprint (SHA-256 of the public key) says whose key it was.
 */
import { sha256Hex, toHex } from './hash';

const KEY = 'vx.signing-key.v1';
const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;

export interface PublicKeyJwk { kty: 'EC'; crv: 'P-256'; x: string; y: string }
interface StoredKey { priv: JsonWebKey; pub: JsonWebKey; importedAt?: string; label?: string }
interface Keys { priv: CryptoKey; pub: CryptoKey; pubJwk: PublicKeyJwk; imported: boolean; label?: string }

let cached: Promise<Keys> | null = null;

/** One key load per page, so parallel signers never race to create two keys. */
function getKeys() {
  cached ??= loadKeys();
  return cached;
}

const pubOnly = (j: JsonWebKey | PublicKeyJwk): PublicKeyJwk => ({ kty: 'EC', crv: 'P-256', x: j.x!, y: j.y! });

async function loadKeys(): Promise<Keys> {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* storage blocked: key lasts for this visit */ }
  if (raw) {
    const s = JSON.parse(raw) as StoredKey;
    return {
      priv: await crypto.subtle.importKey('jwk', s.priv, ALG, true, ['sign']),
      pub: await crypto.subtle.importKey('jwk', pubOnly(s.pub), ALG, true, ['verify']),
      pubJwk: pubOnly(s.pub),
      imported: !!s.importedAt,
      label: s.label,
    };
  }
  const pair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  try { localStorage.setItem(KEY, JSON.stringify({ priv, pub } satisfies StoredKey)); } catch { /* storage blocked */ }
  return { priv: pair.privateKey, pub: pair.publicKey, pubJwk: pubOnly(pub), imported: false };
}

/** 16 hex digits of SHA-256 over the public key's x and y, grouped in fours */
export async function fingerprintOf(pub: PublicKeyJwk): Promise<string> {
  return (await sha256Hex(`${pub.x}.${pub.y}`)).slice(0, 16).toUpperCase().replace(/(.{4})/g, '$1 ').trim();
}

export async function keyFingerprint(): Promise<string> {
  return fingerprintOf((await getKeys()).pubJwk);
}

export async function signingKeyInfo(): Promise<{ fingerprint: string; publicKey: PublicKeyJwk; imported: boolean; label?: string }> {
  const k = await getKeys();
  return { fingerprint: await fingerprintOf(k.pubJwk), publicKey: k.pubJwk, imported: k.imported, label: k.label };
}

export async function signText(text: string): Promise<{ digest: string; signature: string; publicKey: PublicKeyJwk }> {
  const { priv, pubJwk } = await getKeys();
  const digest = await sha256Hex(text);
  const sig = await crypto.subtle.sign(SIGN, priv, new TextEncoder().encode(text));
  return { digest, signature: toHex(sig), publicKey: pubJwk };
}

function fromHex(h: string): Uint8Array {
  if (!/^([0-9a-f]{2})+$/i.test(h)) throw new Error('The signature is not hex.');
  return new Uint8Array(h.match(/.{2}/g)!.map((x) => parseInt(x, 16)));
}

/** Checks a signature with the public key given, or with this browser's key when none is given (reports made before keys were embedded). */
export async function verifyText(text: string, signatureHex: string, pub?: PublicKeyJwk): Promise<boolean> {
  const key = pub ? await crypto.subtle.importKey('jwk', pubOnly(pub), ALG, false, ['verify']) : (await getKeys()).pub;
  return crypto.subtle.verify(SIGN, key, fromHex(signatureHex) as BufferSource, new TextEncoder().encode(text));
}

/* ---------- the signed report file (vortex-signed-report/1) ---------- */

export const REPORT_FORMAT = 'vortex-signed-report/1';

export interface SignedReportFile {
  format: typeof REPORT_FORMAT;
  report: string;
  createdAt: string;
  /** the exact text that was signed: a JSON summary of the case (hashes, verdict, checks, custody head) */
  signedText: string;
  digest: string;
  signature: string;
  algorithm: 'ECDSA P-256 with SHA-256 (IEEE P1363 r||s)';
  publicKey: PublicKeyJwk;
  keyFingerprint: string;
}

export interface VerifyOutcome {
  valid: boolean;
  fingerprint?: string;
  /** what the signed text says, when it parses */
  summary?: { case?: string; file?: string; sha256?: string; verdict?: string; evidence?: string };
  createdAt?: string;
  /** this browser's own key signed it */
  ownKey?: boolean;
  /** the evidence file given matches the SHA-256 in the signed text */
  evidenceMatches?: boolean;
  problems: string[];
}

/** Checks a signed report file on its own: the signature against the key inside it, the digest, and optionally the evidence file's hash. */
export async function verifySignedReport(json: string, evidence?: ArrayBuffer): Promise<VerifyOutcome> {
  const problems: string[] = [];
  let f: SignedReportFile;
  try {
    f = JSON.parse(json) as SignedReportFile;
  } catch {
    return { valid: false, problems: ['This is not a Vortex signed report file (it is not JSON).'] };
  }
  if (f.format !== REPORT_FORMAT || typeof f.signedText !== 'string' || typeof f.signature !== 'string' || !f.publicKey?.x || !f.publicKey?.y) {
    return { valid: false, problems: ['This is not a Vortex signed report file (format, signed text, signature or public key missing).'] };
  }
  let sigOk = false;
  try {
    sigOk = await verifyText(f.signedText, f.signature, f.publicKey);
    if (!sigOk) problems.push('The signature does not match the signed text and key: the report was changed after signing, or the signature belongs to another report.');
  } catch (e) {
    problems.push(`The signature or key could not be read: ${String(e)}`);
  }
  const fingerprint = await fingerprintOf(f.publicKey);
  if (f.keyFingerprint && f.keyFingerprint !== fingerprint) problems.push('The fingerprint written in the file is not the fingerprint of the key in the file.');
  if (f.digest && f.digest !== (await sha256Hex(f.signedText))) problems.push('The digest written in the file is not the SHA-256 of the signed text.');
  let summary: VerifyOutcome['summary'];
  try {
    const s = JSON.parse(f.signedText) as Record<string, string>;
    summary = { case: s.case, file: s.file, sha256: s.sha256, verdict: s.verdict, evidence: s.evidence };
  } catch { /* signed text is not JSON: still checked as bytes */ }
  let evidenceMatches: boolean | undefined;
  if (evidence) {
    evidenceMatches = !!summary?.sha256 && (await sha256Hex(evidence)) === summary.sha256;
    if (!evidenceMatches) problems.push('The evidence file given does not have the SHA-256 the report was signed over.');
  }
  const own = (await getKeys()).pubJwk;
  return { valid: sigOk && problems.length === 0, fingerprint, summary, createdAt: f.createdAt, ownKey: own.x === f.publicKey.x && own.y === f.publicKey.y, evidenceMatches, problems };
}

/* ---------- key backup and import ---------- */

export const KEY_FORMAT = 'vortex-signing-key/1';

/** The private key as a JWK file. Whoever holds it can sign reports in this key's name. */
export async function exportPrivateKey(): Promise<string> {
  await getKeys();
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* blocked */ }
  if (!raw) throw new Error('This browser does not let Vortex keep a key, so there is nothing to export.');
  const s = JSON.parse(raw) as StoredKey;
  return JSON.stringify({ format: KEY_FORMAT, label: s.label ?? null, fingerprint: await fingerprintOf(pubOnly(s.pub)), privateKey: s.priv }, null, 2);
}

export async function exportPublicKey(): Promise<string> {
  const k = await getKeys();
  return JSON.stringify({ format: `${KEY_FORMAT}-public`, label: k.label ?? null, fingerprint: await fingerprintOf(k.pubJwk), publicKey: k.pubJwk }, null, 2);
}

/** Replaces this browser's signing key with one from a file (a Vortex key file, or a bare P-256 private JWK). Returns the new fingerprint. */
export async function importPrivateKey(text: string, label?: string): Promise<string> {
  let j: { privateKey?: JsonWebKey; label?: string } & JsonWebKey;
  try { j = JSON.parse(text); } catch { throw new Error('The file is not JSON.'); }
  const priv = (j.privateKey ?? j) as JsonWebKey;
  if (priv.kty !== 'EC' || priv.crv !== 'P-256' || !priv.d || !priv.x || !priv.y) throw new Error('The file does not hold a P-256 private key (a JWK with kty EC, crv P-256 and d, x and y).');
  const clean: JsonWebKey = { kty: 'EC', crv: 'P-256', d: priv.d, x: priv.x, y: priv.y };
  const key = await crypto.subtle.importKey('jwk', clean, ALG, true, ['sign']);
  // prove the two halves belong together before replacing anything
  const probe = new TextEncoder().encode('vortex key check');
  const sig = await crypto.subtle.sign(SIGN, key, probe);
  const pub = pubOnly(priv);
  if (!(await crypto.subtle.verify(SIGN, await crypto.subtle.importKey('jwk', pub, ALG, false, ['verify']), sig, probe))) throw new Error('The private and public parts of the key do not belong together.');
  const stored: StoredKey = { priv: clean, pub, importedAt: new Date().toISOString(), label: label || j.label || undefined };
  localStorage.setItem(KEY, JSON.stringify(stored));
  cached = null;
  return fingerprintOf(pub);
}
