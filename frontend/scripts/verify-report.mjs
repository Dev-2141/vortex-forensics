#!/usr/bin/env node
/**
 * Checks a Vortex signed report file without the app, using only Node's crypto:
 *   node scripts/verify-report.mjs R-2026-010.vortex-report.json [evidence.jpg]
 * Prints whether the signature matches the signed text and the public key in the file, the key's
 * fingerprint (compare it with the one the analyst or lab publishes) and, if an evidence file is
 * given, whether its SHA-256 is the one the report was signed over.
 */
import { readFileSync } from 'node:fs';
import { createHash, createPublicKey, verify } from 'node:crypto';

const [file, evidence] = process.argv.slice(2);
if (!file) { console.error('usage: node scripts/verify-report.mjs REPORT.vortex-report.json [EVIDENCE]'); process.exit(2); }
const f = JSON.parse(readFileSync(file, 'utf8'));
if (f.format !== 'vortex-signed-report/1') { console.error('not a Vortex signed report file'); process.exit(2); }
const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: f.publicKey.x, y: f.publicKey.y }, format: 'jwk' });
const ok = verify('sha256', Buffer.from(f.signedText, 'utf8'), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(f.signature, 'hex'));
const fp = createHash('sha256').update(`${f.publicKey.x}.${f.publicKey.y}`).digest('hex').slice(0, 16).toUpperCase().replace(/(.{4})/g, '$1 ').trim();
const s = JSON.parse(f.signedText);
console.log(`signature: ${ok ? 'VALID' : 'NOT VALID'}`);
console.log(`key fingerprint: ${fp}${f.keyFingerprint && f.keyFingerprint !== fp ? ' (the file claims another fingerprint)' : ''}`);
console.log(`report ${f.report}, signed ${f.createdAt}: case ${s.case}, ${s.file}, verdict ${s.verdict} (${s.evidence})`);
let good = ok;
if (evidence) {
  const h = createHash('sha256').update(readFileSync(evidence)).digest('hex');
  console.log(`evidence SHA-256 ${h}: ${h === s.sha256 ? 'matches' : 'DOES NOT MATCH'} the report`);
  good &&= h === s.sha256;
}
process.exit(good ? 0 : 1);
