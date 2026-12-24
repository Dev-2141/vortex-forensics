/**
 * Real example photos shipped in public/samples/ (sources, licences and the truth
 * about each file are in public/samples/CREDITS.md; scripts/build_samples.py makes them).
 * They are fetched as files so the checks read exactly the bytes on disk.
 */

/** The Try a sample photo: a real Pixel 2 photo with a car and a lamp post removed by
 *  LaMa, an AI inpainting model. Its untouched original is the case capitol_pixel2.jpg. */
export const SAMPLE_FILE = 'capitol_ai_eraser.jpg';

const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };

export async function sampleFile(name: string): Promise<File> {
  const res = await fetch(`${import.meta.env.BASE_URL}samples/${name}`);
  if (!res.ok) throw new Error(`Sample ${name} could not be loaded (${res.status})`);
  const blob = await res.blob();
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return new File([blob], name, { type: TYPES[ext] ?? blob.type, lastModified: Date.UTC(2026, 11, 13) });
}

/** The answer key for each example photo, matched by SHA-256 so a different file with the
 *  same name never gets it. Rebuilding the samples changes the hashes; update them here. */
export const SAMPLE_TRUTH: Record<string, string> = {
  '624dd02ad1550f2b504945ab0f85bbcfe4ab0a0778bb9a3ad3f1a6d636429370': 'Example photo, untouched: the Google Pixel 2 original, byte for byte as published.',
  '92efe1b8a73b8eddcb40e317e49675ec2b680b7f3bb336a908486fbb69b6ff10': 'Example photo, AI-edited: a car and a lamp post were removed by LaMa (AI inpainting) and the camera details were kept, with no AI label.',
  '9c508bec3f6eac49128b6298710c594c8775747f3cd56107508d537970053d73': 'Example photo, re-shared: the Pixel 2 original resized and re-saved at quality 70 with the metadata stripped, as WhatsApp does.',
  '958b06c3f1ee6ad94ee628f2d852a5a7bd4b3b66e0cb361ada1621c9256c0f5b': 'Example photo, AI-edited and labelled: people and a bottle were removed by LaMa, and the file carries the IPTC label AI editors write.',
  '099424dea8fc999739c928b0803999fab4e5da2d7711df0764f21707f3a170e4': 'Example photo, manipulated: one couple was copied further along the shore with a soft-edged clone stamp. The copy-move check finds it by matching the fine grain of the two areas',
  'a7b6e3b32010d897c007f2db843304513ed161f1f3a717da1571e27a24997267': 'Example photo, exported: a crop of an iPhone 5 photo saved as PNG, which drops every camera field. The picture is real, but nothing in the file can vouch for it.',
};
