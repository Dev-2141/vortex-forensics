/**
 * C2PA signature and hash-binding validation, with the Content Authenticity Initiative's own SDK
 * (@contentauth/c2pa-web, MIT, the WebAssembly build of c2pa-rs). It checks that the claim signature is
 * valid for the certificate in the file, that the certificate chain is well formed, and that the hash
 * binding still matches the bytes, so a picture changed after signing is caught.
 *
 * The SDK (about 9 MB of WebAssembly) is loaded only when a file carries content credentials, so other
 * files cost nothing. Trust in the signer (whether the certificate comes from an authority on a C2PA
 * trust list) is not checked: no trust list ships with Vortex, and the result says so.
 */

export type C2paValidity = 'valid' | 'invalid' | 'unreadable';

export interface C2paIssue { code: string; explanation?: string }

export interface C2paValidation {
  validity: C2paValidity;
  /** the SDK's own word: Valid, Invalid or Trusted */
  state?: string;
  /** failures that mean the picture or its claim changed after signing */
  tampered: C2paIssue[];
  /** every other failure (bad or missing signature, broken certificate, unsupported algorithm) */
  failures: C2paIssue[];
  /** checks that passed, by code */
  passed: string[];
  issuer?: string;
  commonName?: string;
  signedAt?: string;
  algorithm?: string;
  ms: number;
  error?: string;
}

// codes from the C2PA specification, section 15 (validation): a content hash that no longer matches the
// asset, or a hashed assertion that no longer matches the claim, means something changed after signing
const TAMPER = /dataHash\.mismatch|boxesHash\.mismatch|bmffHash\.mismatch|collectionHash\.mismatch|assertion\.hashedURI\.mismatch|ingredient\.hashedURI\.mismatch|manifest\.compressed\.invalid/i;

type Sdk = typeof import('@contentauth/c2pa-web');
let sdk: Promise<{ mod: Sdk; c2pa: Awaited<ReturnType<Sdk['createC2pa']>> }> | null = null;

function load() {
  sdk ??= (async () => {
    const [mod, wasm] = await Promise.all([
      import('@contentauth/c2pa-web'),
      import('@contentauth/c2pa-web/resources/c2pa.wasm?url'),
    ]);
    const c2pa = await mod.createC2pa({ wasmSrc: wasm.default });
    return { mod, c2pa };
  })();
  sdk.catch(() => { sdk = null; });
  return sdk;
}

const MIME: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heif: 'image/heif', avif: 'image/avif', tiff: 'image/tiff', gif: 'image/gif' };

interface Status { code: string; explanation?: string }

export async function validateC2pa(file: Blob, format?: string): Promise<C2paValidation> {
  const t0 = performance.now();
  try {
    const { mod, c2pa } = await load();
    const type = file.type || (format ? MIME[format] : undefined);
    // trust lists are not shipped with Vortex, so trust is not verified; everything else is
    const ctx = new mod.Context({ verify: { verifyTrust: false } });
    const reader = await mod.Reader.fromBlob(c2pa, type, file, ctx);
    if (!reader) return { validity: 'unreadable', tampered: [], failures: [], passed: [], ms: Math.round(performance.now() - t0), error: 'No content credentials found by the C2PA SDK' };
    try {
      const store = (await reader.manifestStore()) as unknown as {
        active_manifest?: string; validation_state?: string; validation_status?: Status[];
        validation_results?: { activeManifest?: { success?: Status[]; failure?: Status[]; informational?: Status[] } };
        manifests?: Record<string, { signature_info?: { issuer?: string; common_name?: string; time?: string; alg?: string } }>;
      };
      const active = store.validation_results?.activeManifest;
      const all: Status[] = [...(active?.failure ?? []), ...(store.validation_status ?? [])];
      const seen = new Set<string>();
      const fails = all.filter((s) => {
        const k = `${s.code}|${s.explanation ?? ''}`;
        if (seen.has(k)) return false;
        seen.add(k);
        // trust is not checked, so "untrusted signer" is not a failure here
        return !/signingCredential\.untrusted|trust/i.test(s.code);
      }).map((s) => ({ code: s.code, explanation: s.explanation }));
      const tampered = fails.filter((f) => TAMPER.test(f.code));
      const failures = fails.filter((f) => !TAMPER.test(f.code));
      const sig = store.active_manifest ? store.manifests?.[store.active_manifest]?.signature_info : undefined;
      return {
        validity: fails.length ? 'invalid' : 'valid',
        state: store.validation_state,
        tampered, failures,
        passed: (active?.success ?? []).map((s) => s.code),
        issuer: sig?.issuer, commonName: sig?.common_name, signedAt: sig?.time, algorithm: sig?.alg,
        ms: Math.round(performance.now() - t0),
      };
    } finally {
      await reader.free();
    }
  } catch (e) {
    return { validity: 'unreadable', tampered: [], failures: [], passed: [], ms: Math.round(performance.now() - t0), error: e instanceof Error ? e.message : String(e) };
  }
}
