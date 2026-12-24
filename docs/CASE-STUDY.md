# Vortex: case study

Vortex is an image forensics workstation that tells an analyst whether a photo was made or changed
with AI, and hands over evidence they can defend. It is a working prototype, a React app and a
FastAPI backend, merged to `main` on 16 December 2026. Every number below comes from
[evaluation.md](evaluation.md) in this repository.

<p align="center"><img src="images/hero.jpg" alt="Vortex home screen" width="100%"></p>

## The problem

Spotting a fake is half the job. The other half is proving how you know. An investigator or a
journalist has to show that the file was not changed after intake, which checks were run, what each
one found and how often each one is wrong.

- Paid forensic suites do this, but they are closed and expensive.
- Free tools give clues, such as metadata and error level analysis, but no hashes, no custody log,
  no case files and no signed report, and they rarely publish an error rate.
- Most suspicious images in India arrive as WhatsApp copies: resized and re-compressed, which erases
  many of the traces detectors rely on.

The goal was a free tool that does the whole workflow, and that is honest about what it cannot tell.

## Approach

Vortex treats the case, not the detector, as the product. Every photo goes through the same path.

1. **Lock the evidence.** The app records SHA-256 and MD5 of the original, keeps it read-only and
   starts a custody log in which each entry carries the hash of the one before it.
2. **Run the browser checks.** Ten checks run on the analyst's own machine: AI labels and C2PA,
   metadata and a device card, file structure, embedded thumbnail, error level analysis, JPEG ghosts,
   noise, frequency spectrum, copy-move and histogram.
3. **Ask the backend.** A FastAPI service runs Vortex TraceNet, my own localizer, and fuses its map
   statistics with two file properties into a calibrated probability. Published detectors (NPR, SAFE
   and PSCC-Net, with FreqNet and ManTra-Net optional) run alongside and feed the region map. The
   backend also scans the file for hidden threats and returns the measured error rates behind its
   answer.
4. **Decide in three ways.** The answer is AI or edited, no signs of manipulation, or inconclusive.
   Inconclusive is a real answer, not a failure.
5. **Hand over a signed report.** The report lists every check, its finding, its error rate and the
   custody log, and is signed with an ECDSA P-256 key so later changes show.

| | |
|---|---|
| <img src="images/case-ai-label.jpg" alt="Case flagged from its AI label"> A case marked AI-generated or AI-edited because the file's own metadata says so | <img src="images/custody-tamper.jpg" alt="Custody log with a broken chain"> The custody log after a tamper demo: Verify chain shows where it breaks |

## Design decisions

- **A defendable workflow, not a better detector.** Hashes, custody, a report and error rates are
  what make a finding usable. Better detectors can be swapped in later.
- **Three answers, not two.** Forcing every photo into real or fake hides uncertainty. Thresholds
  were fitted so at most about 5% of genuine calibration photos are flagged; everything between the
  two thresholds is inconclusive.
- **My own localizer.** On this test set the published detectors barely beat chance at finding small
  inpainted edits (AUC 0.49 to 0.51 for NPR, SAFE and PSCC-Net). So I trained Vortex TraceNet, a small
  CNN (about 0.16 MB) on noise residuals. It reached an AUC of 0.73 as a check and 0.78 per pixel.
- **Published detectors shown, not trusted blindly.** NPR and SAFE gave some genuine camera photos
  scores up to 1.0, so they appear in the report but do not decide the verdict.
- **Split by source photo.** Training, calibration and test sets are 40%, 30% and 30% of the original
  photos, so no copy of a test photo was seen in training or calibration.
- **Weak checks are shown but never counted.** Error level analysis, noise and frequency checks barely
  separated edited from genuine images, so the report shows their evidence without letting them push
  the verdict.
- **Red only when the verdict says AI.** Before this gate, 23.5% of a genuine photo's area was painted
  red on average. After it, 5.6%.
- **Browser first.** Hashing and the ten browser checks run locally, so a photo is locked and checked
  before anything leaves the machine. The app also ignores any backend answer whose SHA-256 does not
  match the intake hash.
- **Honest screens.** Where a check is not connected or not measured, the app says so instead of
  showing a placeholder result.

## Results, with honest limits

Measured on 332 held-out test images (74 genuine camera photos, 258 AI-edited), each saved both as a
high-quality JPEG and as a WhatsApp-style copy.

| Measure | Result |
|---|---|
| Genuine photos wrongly called AI or edited | 12.2% (95% interval 6.5% to 21.5%) |
| AI-edited images wrongly cleared | 17.1% (13.0% to 22.1%) |
| Answered inconclusive | 39.2% |
| Accuracy on images it did decide | 73.8% |
| Ranking quality (ROC AUC) | 0.77 |
| Region map F1 against the true edit | 0.49 (0.30 as the app shows it, with red only under an AI verdict) |
| Median time per image, one CPU core | 18.4 seconds |

<p align="center"><img src="images/region-map.jpg" alt="Region map example" width="80%"></p>
<p align="center"><sub>Vortex TraceNet running in the browser on a real beach photo where three people were removed with LaMa. The heat view (right) lights up the removed spots; the overall score (30.5%) stays below the AI threshold, so the left view draws them yellow, as uncertain.</sub></p>

These are prototype numbers, not production ones.

- Forced to answer yes or no for every image, it would wrongly flag 32.4% of genuine photos. The
  inconclusive answer is what keeps false alarms down.
- WhatsApp-style copies are much harder: region F1 drops from 0.58 to 0.67 on high-quality copies to
  0.28 to 0.41 on WhatsApp copies, and only 11% to 35% of WhatsApp-style edits are flagged.
- The test set is small (74 genuine photos), so the intervals are wide.
- Not measured: commercial editors (Meta AI, Gemini, Photoshop Generative Fill, phone eraser tools),
  fully generated images, and the ten browser checks, which have no error rates yet.
- The backend has 21 automated tests. The app has been tested through its code, not yet on my own
  laptop or in a real browser session with the backend running.

## What I learned

- **Published numbers do not travel.** Detectors with strong results in their papers scored near
  chance on local inpainting saved as JPEG. Measuring on my own split was the only way to know.
- **Compression is the real enemy.** An edit that is easy to find in a clean JPEG gets much harder
  after a WhatsApp-style re-save, which is how most images in India actually arrive.
- **Saying "I don't know" is a feature.** An inconclusive answer cut false alarms on genuine photos
  from 32% to 12%, at the cost of not deciding about 4 in 10 images.
- **How a result is shown matters as much as the score.** Painting red only under an AI verdict cut
  the false red on genuine photos from 23.5% to 5.6% without changing the model.
- **Evidence handling is engineering too.** Hash-chained custody, read-only originals and signed
  reports were as much work as the detectors, and they are what a reviewer can check.

## Next steps

- Finish the checks being added now: PRNU camera-noise matching, lighting consistency and result charts.
- Measure real edits from Meta AI, Gemini and Photoshop using pairs of original and edited photos.
- Try stronger detectors such as TruFor and B-Free, which could not be downloaded in the build environment.
- Measure error rates for the ten browser checks.
- Validate C2PA signatures, not just detect their presence.
- Replace the per-browser demo signing key with a lab key.

Built by Devapriyan G S. Back to the [README](../README.md).
