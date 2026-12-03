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
