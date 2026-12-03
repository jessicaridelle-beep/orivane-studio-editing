# ORIVANE Studio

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

The application keeps imported media and autosaves in IndexedDB. Native preview decoding depends on the platform, and export decoding depends on WebCodecs or the browser recorder. Unsupported MOV codecs can be converted to browser-compatible H.264 MP4 or VP8/VP9 WebM. GIFs are treated as stills. The browser's storage quota applies. Offline editing works after the app assets load and the service worker installs. User files do not leave the browser. The hosted app and a separate GitHub Pages installation each have their own storage.

## Optional model endpoint

In the AI panel, expand **Provider and privacy**. **Local analysis & presets** keeps content on the device. **ORIVANE account provider** uses the existing Nexus AI chat worker and its Fast, Thinking and Pro modes, origin policy and usage limits. The hosted editor communicates through a small origin-restricted bridge in the Nexus-ai repository. GitHub Pages on the existing ORIVANE origin can use the chat endpoint directly. Studio never receives account credentials or changes account permissions.

The ORIVANE chat endpoint accepts text only. It receives the approved prompt, timeline metadata and measured evidence rather than video bytes, audio bytes or sampled images. For still-frame understanding, configure an OpenAI-compatible provider that accepts JPEG image content and JSON responses using the separate planner server:

```sh
ORIVANE_AI_MODEL=your-text-model npm run ai
```

The default model URL is a local Ollama-compatible API at `http://127.0.0.1:11434/v1/`. Connect a local editor to `http://127.0.0.1:8787/plan`. For remote use, provide an HTTPS reverse proxy with access controls and request quotas. Set exact browser origins in `ORIVANE_APP_ORIGINS`, the provider in `ORIVANE_AI_BASE_URL`, and any `ORIVANE_AI_KEY` server-side. Optional overrides are `ORIVANE_AI_MODEL_FAST`, `ORIVANE_AI_MODEL_THINKING`, and `ORIVANE_AI_MODEL_PRO`. Set `ORIVANE_AI_MODEL_VISION` only for a provider that accepts the OpenAI-compatible image schema. Selecting **Include sampled JPEGs** and approving the individual request lets Studio send up to four timestamped stills. Full footage and audio never go through this adapter. Subtitles can be supplied as text. Chat state is session-only and project preferences are opt-in.

**Automatic Editor** and **Director** analyze attached source media before planning. With the local provider they assemble source sections picked from decoded motion evidence and align edits with measured beats. In both paths, review the plan, preview it against the current timeline, and approve to create a single undo entry. Attach a reference and enable **Reference** to use measured reference cut rhythm without including the reference in the output. Local analysis reports approximate cuts, movement, luminance, contrast, palettes, dark runs, beats and silence. Scans are bounded to the first 120 seconds per attachment and are not semantic visual or speech recognition.

## Current implementation and limits

| Area | Status |
| --- | --- |
| Editing | Local import and relink, multitrack editing, frame stepping, clip snapping, non-destructive move/trim/split, duplicate, keyboard copy/paste, track locking/hiding/muting and undo/redo. Grouping and nested compositions are pending. |
| Animation | Transform, style, volume, mask and velocity graphs, Bézier handles, presets, transition controls, reverse and freeze. Reverse audio is rendered by the worker and is silent in live preview. Frame blending, optical flow and automatic velocity edits are pending. |
| Effects and color | Stackable Canvas effects, brightness/contrast/saturation/hue, before/after, presets, blend modes and basic masks. GPU shaders, GPU backend switching, proxy editing, LUTs, scopes, chroma key, feathering and tracking are pending. |
| Audio and subtitles | Waveforms, beat detection, volume curves, fades, bass, echo, normalization on worker export, audio extraction, custom fonts, caption styling, SRT/VTT import and SRT export. Native preview normalization is approximate. Denoising, pitch shifting, reverb and transcription are pending. |
| AI | Attachment chat, content measurements, opt-in text model integration, configurable still-frame vision adapter, automatic assembly, beat-aligned transitions, structured editing and project preferences. Reference matching is limited to measured rhythm. Generated effects use validated combinations of built-in effects. Semantic video/audio understanding, arbitrary shaders, automatic transcription and asset generation are pending. |
| Devices | Installable static PWA with touch-ready layout. Device-specific throughput, fullscreen orientation, memory and maximum export settings need physical Android testing. |

See [the Studio diagnostic report](STUDIO-DIAGNOSTICS.md) for verification details.

## Credits

The Shibuya demo image is cropped and color-graded from [Foresta on Unsplash](https://unsplash.com/it/foto/affollato-incrocio-di-shibuya-di-notte-con-molte-persone-ExFEKwMR1Qk), under the [Unsplash License](https://unsplash.com/license). The demo video animates that still. The soundtrack is an original synthesized test track. The vendored Mediabunny build includes its [license](public/vendor/MEDIABUNNY-LICENSE).
