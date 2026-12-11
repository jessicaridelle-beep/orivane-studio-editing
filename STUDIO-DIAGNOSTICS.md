# Studio diagnostics · multimodal editing update

The checks used the bundled public demo and a synthetic soundtrack. This report contains only technical results.

| Check | Result |
| --- | --- |
| Unit and integration suite | 15 passed. Timeline, PCM mix, clip analysis statistics, model response validation, operation references, keyframes, persistence, mock provider and subtitle checks. |
| Desktop Chromium automatic edit | Two distinct video test clips and one WAV attached. Decoded 14 frames per clip. Detected the hard cut at about 1.93 s and 23 beat onsets in the soundtrack. |
| Plan and approval | Two visual clips and one audio clip. Second transition placed at the measured 2.483 s beat. Preview, editable velocity and scale keys, effects, undo/redo and local save checks passed. |
| Browser render | 854 × 480 at 24 FPS, VP8 video with Opus audio, about 4.98 seconds. FFmpeg decoded both streams and FFplay opened the file. |
| Runtime report | Zero structural issues on the resulting timeline. No private content in the downloadable report. |
| Mock vision UI | No request before approval. After approval, one bounded JPEG and measured evidence reached the test endpoint. Returned effect applied after review. |
| Real ORIVANE | The live site-info route returned all three model modes. The live inference attempt timed out. A live model-produced timeline is unverified. |
| Hardware | Touch emulation passed scrubbing, selection, split/undo and inspector controls. Native OnePlus Pad 3 throughput and hardware GPU support are unverified. |

The initial scene detector missed a grayscale hard cut. Adjusting the score to include more spatial and palette evidence recovered it. Browser testing found that transient timestamps overwrote waveform amplitudes and that a flash transition started with a dark frame. The audio arrays now use separate fields and the flash overlays the visible clip.

## AI reliability fix

- 19 automated tests passed, including stream completion, rate-limit/error handling, retry state, operation auditing, and private-host cache isolation.
- Browser tests passed for missing footage and music, one message per consent/retry flow, simulated HTTP 401 fallback, and validated operations from a mock model.
- Local sample run analyzed two clips and a soundtrack, created three editable clips directly, aligned a transition at 2.483 seconds, and passed undo, redo, and export. The 854 × 480, 24 FPS WebM played in FFplay.
- Chromium touch emulation passed timeline interaction checks. Native tablet performance was not measured.
- Real ORIVANE Fast returned a completed streamed response, whereas the one-shot version timed out. Complex live plans can exceed the response window and fall back to local assembly.

## 2.0 release verification

- Node regression suite: 30 tests passing (prior 19 preserved and 11 new), including source selection, editable captions, timeline repair, silence cutting, grading migration, synthesized WAV, mocked real media adapter contract and private-host cache isolation.
- Dependency-free static production build passes.
- Provider transcription and speech endpoints were tested with an in-process mock service; no paid provider was contacted. Native Android performance and physical GPU throughput are not verified.
