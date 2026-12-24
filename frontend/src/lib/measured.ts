/**
 * Error rates of the classic checks, measured in this browser on 18-19 December 2026 with the app's own code
 * (frontend/measure.html, browser test script in docs/evaluation.md, "Eval v5"):
 *  - 463 genuine photos: 155 camera originals from 155 camera models, the same saved again at quality 92, and a
 *    WhatsApp-style copy (1600 px, quality 75, metadata removed);
 *  - 668 AI-edited copies of them (LaMa, MAT, MI-GAN, FcF, ZITS and latent-diffusion inpainting, quality 92 and WhatsApp);
 *  - 120 made-up splices (a patch from another photo pasted in) and 52 made-up clones of real scenes, at quality 92/90 and WhatsApp.
 * "Flagged" counts moderate or strong findings, the ones that can move the verdict.
 */
export const MEASURED: Record<string, string> = {
  provenance: 'Flagged none of 463 genuine photos. Finds only labels the file or picture carries: none of the 668 AI edits in the test had one.',
  metadata: 'Never flags above a weak note on its own: weak notes on 20 of 463 genuine photos and 16 of 668 AI edits. Missing camera metadata on a shared copy says nothing either way.',
  structure: 'Flagged 1 of 463 genuine photos (unexplained data after a camera original). Planted ZIP, PE, PHP and appended data were all caught.',
  thumbnail: 'Flagged 2 of 155 camera originals (a different shape); none called a different picture. Could only be tested on genuine files: the edited copies in the test carry no thumbnail.',
  ela: 'Not a reliable sign on its own: a different-looking patch turned up in 15% of 463 genuine photos, 17% of 668 AI edits and 24% of 120 splices. Shown as a lead and never decides the verdict.',
  ghost: 'Not a reliable sign on its own: a patch with another compression history turned up in 5% of 463 genuine photos, 6% of 668 AI edits and 8% of 120 splices. Shown as a lead and never decides the verdict.',
  noise: 'Gives weak leads only: a region with different noise in 38% of genuine photos, 39% of AI edits and 52% of splices, so it does not separate them.',
  spectrum: 'Weak notes on 8 of 463 genuine photos and 10 of 668 AI edits. It does not separate them.',
  'copy-move': 'Found 32 of 52 clones in real scenes (17 of 26 at quality 90, 15 of 26 after a WhatsApp-style save); flagged 1 of 463 genuine photos. Misses clones of flat areas (none of 68 colour-chart clones found).',
  dq: 'Measured on 24 December 2026 on pictures it was not tuned on: found 31 of 40 splices into a photo that had been shared before (ADQ), 8 of 40 splices into camera originals, and flagged 8 of 465 genuine pictures (1 at moderate). Splices whose donor photo was resized lose the grid, so the eval v5 splice set is not used here.',
  faces: 'Measured on 24 December 2026 on 23 emulated face swaps and their 23 untouched photos, each at quality 92 and WhatsApp-style: the face finder found 41 of 46 swapped faces; 9 of those 41 were marked softer than their surroundings, against 2 of 158 genuine faces. On 465 genuine camera photos and their copies it gave the weak note on 10 (2.2%). Too few swaps to trust; shown as a weak lead only.',
  histogram: 'Flagged none of the 1,373 test photos: it only sees strong levels or contrast edits, which the test did not contain.',
};

/** Checks whose flags were measured to fire as often on genuine photos as on edited ones: shown as leads, capped at weak. */
export const LEAD_ONLY = new Set(['ela', 'ghost']);
