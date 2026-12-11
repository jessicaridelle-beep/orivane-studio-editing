# ORIVANE Studio 2.0

ORIVANE Studio is a local-first browser video editor for tablet and desktop. It opens with an editable 12-second sample, **Midnight Circuit**. Open the project dashboard using the top-left wordmark, then create a project or download a portable `.orivane` project package. Project packages contain editable timeline metadata and the available original media.

## Run and build

```sh
npm test
npm run build
python3 -m http.server 8000 --directory dist
```

Open [the local editor](http://127.0.0.1:8000). Use HTTPS or localhost for WebCodecs and service-worker functionality. The dependency-free build copies static files to `dist/`. The GitHub Actions workflow publishes this folder when Pages is configured to use GitHub Actions. The planner server is outside the static build.

To add footage, select **Import media**, then drag a library item into a compatible track or tap its **+** button. Move and trim with the timeline clip and its edges. On desktop, Space toggles playback, S splits, left/right steps frames, and Ctrl/Cmd-Z undoes. Use the Inspector for numeric adjustments and keyframes. Use overlapping clips and a fade transition for a cross-dissolve.

### Export and media handling

The main exporter uses timestamped WebCodecs frames and a PCM audio mixer in a worker. Mediabunny handles container parsing and muxing. Codec options depend on browser support and the chosen dimensions. Native MediaRecorder is available for compatible formats as a real-time fallback. When that fallback is selected, keep the editor visible. Start with a short 480p or 720p test on a new device. Export limits are five minutes and an estimated 200 MB per output.

The application keeps imported media and autosaves in IndexedDB. Native preview decoding depends on the platform, and export decoding depends on WebCodecs or the browser recorder. Unsupported MOV codecs can be converted to browser-compatible H.264 MP4 or VP8/VP9 WebM. GIFs are treated as stills. The browser's storage quota applies. Offline caching is available on public and local deployments after the service worker installs. The private hosted site keeps its sign-in flow online and does not precache protected pages. User files remain local unless the user expressly approves a configured media-model request. The hosted app and a separate GitHub Pages installation each have their own storage.

## Optional model endpoint

In the AI panel, expand **Provider and privacy**. **Local analysis & presets** keeps content on the device. **ORIVANE account provider** uses the existing Nexus AI chat worker and its streaming chat transport, Fast, Thinking and Pro modes, origin policy and usage limits. The hosted editor communicates through a small origin-restricted bridge in the Nexus-ai repository. GitHub Pages on the existing ORIVANE origin can use the chat endpoint directly. Studio never receives account credentials or changes account permissions.

The ORIVANE chat endpoint accepts text only. It receives the approved prompt, timeline metadata and measured evidence rather than video bytes, audio bytes or sampled images. For still-frame understanding, configure an OpenAI-compatible provider that accepts JPEG image content and JSON responses using the separate planner server:

```sh
ORIVANE_AI_MODEL=your-text-model npm run ai
```

The default model URL is a local Ollama-compatible API at `http://127.0.0.1:11434/v1/`. Connect a local editor to `http://127.0.0.1:8787/plan`. For remote use, provide an HTTPS reverse proxy with access controls and request quotas. Set exact browser origins in `ORIVANE_APP_ORIGINS`, the provider in `ORIVANE_AI_BASE_URL`, and any `ORIVANE_AI_KEY` server-side. Optional overrides are `ORIVANE_AI_MODEL_FAST`, `ORIVANE_AI_MODEL_THINKING`, and `ORIVANE_AI_MODEL_PRO`. Set `ORIVANE_AI_MODEL_VISION` only for a provider that accepts the OpenAI-compatible image schema. Selecting **Include sampled JPEGs** and approving the individual request lets Studio send up to four timestamped stills. Planning sends no full video or audio. The new speech-recognition route sends a user-approved, bounded mono WAV separately. Subtitles can be supplied as text. Chat state is session-only and project preferences are opt-in.

**Automatic Editor**, **Director**, and clear assembly requests in **Assistant** analyze attached source media before planning. With the local provider they assemble source sections picked from decoded motion evidence and align edits with measured beats. An automatic request can place a validated, append-only edit immediately in one undo entry. Changes to existing clips still need review and approval. When the remote provider fails, automatic editing can continue locally and reports which path ran. Attach a reference and enable **Reference** to use measured reference cut rhythm without including the reference in the output. Local analysis reports approximate cuts, movement, luminance, contrast, palettes, dark runs, beats and silence. Scans are bounded to the first 120 seconds per attachment and are not semantic visual or speech recognition.

## ORIVANE 2.0 workflows

- **Assistant**: local reversible commands (`Split at playhead`, `Move to 3s`, `Trim 1 to 4`, `Animate zoom`, `Remove silence`, `Close gaps`, `Title: Hello`), or open-ended model-directed operations using the existing ORIVANE provider/compatible adapter. All operations are schema-checked and dry-run on a cloned timeline. Existing clips require approval; validated new automatic edits can auto-apply with undo. Operation audits report what was checked/applied/rejected.
- **Automatic Editor / Director**: attach source footage or use **Use timeline sources**. A longer single source with detected scene cuts can yield multiple shots. The local editor aligns available shots to measured beat markers, adds actual editable transitions, grades, keyframes and effect stacks. Disable auto-apply to review before committing. No semantic claims are made from motion statistics.
- **Automatic captions**: select a linked forward audio/video clip (or attach a file). The worker extracts up to 120 seconds of the selected source range to 16 kHz mono WAV. After approval, the configured adapter transcribes real audio, returns timestamped segments and maps them to the timeline's clip offset and speed. Review the words and timing before applying. First 99 segments per request; reversed/frozen/variable-speed clips are not transcribed automatically.
- **AI voiceover**: enter narration and choose a voice. A compatible configured speech model returns an actual audio file; Studio imports it and proposes a timeline placement. No access token is stored in client code.
- **Sound designer**: local original procedural WAV whoosh, impact, glitch, rise, and chime; adjustable duration, audio library and timeline placement. Procedural synthesis is not an AI audio-generation model.
- **Repair assistant**: propose specific source-bound/keyframe repairs without deleting files or rewriting source media. Missing media and ambiguous overlaps are reported, not guessed. **Remove silence** uses actual local PCM silence windows, closes gaps only inside selected forward clip; other tracks stay in place.
- **3D**: open the existing ORIVANE 3D editor or integrated Nexus modeling workspace, export a PNG viewport/camera render, then import it into the video timeline as an editable visual clip. Supports rendered WebM or MP4 as well; transparent PNG is retained. Editable GLB scene rendering and shared 3D object editing are not implemented in the video editor.
- **Color**: keyframeable exposure, temperature, tint, lift, gamma, gain, RGB histogram on demand, presets and before/after. A WebGL2 fragment shader processes the new grade controls in preview and worker export; Canvas pixel lookup tables provide fallback. Other composition remains Canvas 2D. Export checks a hardware-preferred encoder configuration; actual acceleration depends on browser and device.

### Enable automatic captions and voiceovers

The static app cannot securely store a provider API key or run a remote speech model by itself. Run the separate Node adapter on a trusted machine and configure compatible models:

```sh
ORIVANE_AI_MODEL=your-editing-model \
ORIVANE_AI_MODEL_TRANSCRIPTION=your-timestamped-transcription-model \
ORIVANE_AI_MODEL_SPEECH=your-speech-model \
ORIVANE_AI_BASE_URL=https://your-provider.example/v1/ \
npm run ai
```

Set any `ORIVANE_AI_KEY` only in the server environment. The provider needs OpenAI-compatible `/audio/transcriptions` accepting `verbose_json` segment timestamps and `/audio/speech` returning supported audio. Speech features are disabled on unconfigured adapters. Local development accepts loopback; remote hosting requires HTTPS, origin allowlisting, authenticated access, and request quotas (CORS alone is not authentication). The existing ORIVANE account provider remains text-only. This release does not provision a paid model or transmit any user media automatically.

## Current implementation and limits

| Area | Status |
| --- | --- |
| Editing | Multitrack local import/relink, snapping, trim/split/move/duplicate, editable AI operations and undo/redo. Grouping/nested compositions pending. |
| Animation/effects | Keyframes and Bézier curves, new presets, wipe/whip transitions, reverse/freeze, speed ramps, validated effect combinations. Optical flow, arbitrary generated shaders and tracking pending. |
| Color and rendering | WebGL2 grade pass, Canvas fallback, RGB scope, adaptive preview, browser WebCodecs hardware preference. Full GPU compositor/proxies/LUTs pending. |
| Audio | Local PCM beats, transients, silence and peak/RMS/clipping; actual local WAV sound generation. Speech services need a connected adapter. Denoising/pitch shift pending. |
| AI | Existing streaming Nexus model path, compatible text/vision adapter, local editing and assembly fallback, review/audit and repair. Vision uses up to four approved stills; no full semantic video understanding. |
| Devices | Wider mobile AI workspace and larger touch targets. Offline PWA on permitted public hosts only; owner-protected Sites stay online to preserve authorization. Native Android performance requires device testing. |

See [the Studio diagnostic report](STUDIO-DIAGNOSTICS.md) for verification details.

## Credits

The Shibuya demo image is cropped and color-graded from [Foresta on Unsplash](https://unsplash.com/it/foto/affollato-incrocio-di-shibuya-di-notte-con-molte-persone-ExFEKwMR1Qk), under the [Unsplash License](https://unsplash.com/license). The demo video animates that still. The soundtrack is an original synthesized test track. The vendored Mediabunny build includes its [license](public/vendor/MEDIABUNNY-LICENSE).
