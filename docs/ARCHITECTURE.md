# CUT architecture

CUT is a local TypeScript application: a Node server that owns projects and does the heavy work, and a React studio in the browser. There is no cloud component. It runs on macOS (Apple Silicon first) and Linux.

Read `docs/BRIEF.md` for what the product must do, and `PROGRESS.md` for where the build stands.

## Principles

1. **One composition, one renderer.** `@cut/renderer` draws a frame onto a 2D canvas. The browser preview and the Node exporter call the same function with the same project JSON. `@cut/audio` mixes sound with the same code for preview and export (preview plays the actual mix).
2. **Sources are never modified.** Originals are referenced by absolute path. Everything CUT makes lives in the project folder.
3. **Facts before words.** Studios produce `Evidence` first. A hook, script line, title or post caption may only state what evidence supports. If the source changes, the words change.
4. **Everything degrades honestly.** Missing model, network, font, key or audio: do the useful part, say exactly what did not happen. Never return made-up results.
5. **Local by default.** Anything that leaves the computer is a named service with `local: false`, off until the user turns it on. Research sends only generic topic terms.
6. **Untrusted input.** Site text, fetched pages, subtitles, project files and model output are data. They are never executed, never used as instructions, and never turned into shell strings (always `spawn` with an argument array).

## Layout

| Package | Runs in | Owns |
|---|---|---|
| `@cut/core` | both | Project schema (zod), timing, animation, expressions, timeline edits, history, captions, platform profiles, API types, service interfaces, research format |
| `@cut/renderer` | both | `renderFrame`, text layout, effects, 3D, pointer, fonts list |
| `@cut/audio` | both | Mixer, synth, loudness, beats, WAV |
| `@cut/export` | Node | Frame host, chunked render, encoders, export kit, QA of finished files |
| `@cut/media` | Node | ffmpeg wrapper, probing, proxies, waveforms, scenes, motion, faces, visible text |
| `@cut/speech` | Node | Model registry and downloads, transcription, speakers, sound events, denoise, narration, local writer |
| `@cut/website` | Node | Isolated browser, site understanding, exploration, capture, website studio |
| `@cut/footage` | Node | Footage analysis, moments, assembly, footage studio |
| `@cut/director` | Node | Looks, platform recipes, cut builder, fact guard, post copy, openings |
| `@cut/combined` | Node | The studio that joins a website with footage |
| `@cut/film` | Node | Launch films, looping heroes, campaign stills |
| `@cut/assist` | Node | Direction by chat |
| `@cut/reference` | Node | Looks learned from reference videos |
| `@cut/livekit` | Node | CUT Live manifests, matching, guided recordings |
| `@cut/research` | Node | Providers, snapshots, trends, imports |
| `@cut/insights` | Node | Analytics import, retention, comparisons, playbook |
| `@cut/server` | Node | HTTP API, storage, jobs, chat edits |
| `@cut/studio` | browser | The app |
| `@cut/live` | browser | CUT Live player |

Dependencies point down only: core ← renderer, audio ← media, speech ← export, director ← website, footage ← server. Nothing imports from `server` or the apps.

## Folders on disk

`CUT_HOME` (default `~/CUT`): `cut.sqlite`, `cut.log` (faults, with their place in the code), `projects/<id>/`, `trash/`.
`CUT_MODELS` (default `~/.cut/models`): `<model id>/…`.

```
projects/<id>/
  project.cut          the project JSON (atomic writes)
  journal.jsonl        changes since the last save, replayed after a crash
  versions/            named and automatic snapshots
  research.json        research snapshot in force; research/ holds older ones
  media/               narration, voiceover, uploads
  captures/<id>/       state PNGs, layers
  derived/<assetId>/   proxy.mp4, audio.wav, audio-clean.wav, waveform.json, thumbs/, analysis.json;
                       a recording put behind the asset later has its own folder in here, named after its fingerprint;
                       unfinished.jsonl and proxy.work/ hold finished pieces of long work until it is done
  cache/               render chunks, preview mixes, frames (safe to delete)
  exports/<cut>/       finished files and sidecars
```

## Contracts

Signatures are binding. Additive changes are fine; tell the integrator about anything else.

### @cut/renderer
```ts
type Ctx2D = CanvasRenderingContext2D;               // @napi-rs/canvas contexts are cast to this
interface Surface { width: number; height: number; getContext(type: '2d'): Ctx2D | null }
type FrameRequest =
  | { type: 'video'; assetId: string; sec: number }  // source seconds
  | { type: 'image'; assetId: string }
  | { type: 'capture'; captureId: string; frame: number }   // index into capture.frames
  | { type: 'layer'; captureId: string; layerId: string };
interface RenderHost { createCanvas(w: number, h: number): Surface; image(r: FrameRequest): CanvasImageSource | null }
function requestKey(r: FrameRequest): string;
function collectRequests(p: Project, seqId: string, frame: number): FrameRequest[];
interface RenderOptions { scale?: number; captions?: 'burned' | 'none' | 'only'; transparent?: boolean }
interface RenderReport { missing: FrameRequest[]; warnings: string[] }
function renderFrame(ctx: Ctx2D, p: Project, seqId: string, frame: number, host: RenderHost, o?: RenderOptions): RenderReport;
function clipBounds(p: Project, seqId: string, clipId: string, frame: number, host: RenderHost): Rect | null; // sequence px, for editor handles and safe-area checks
const FONTS: { family: string; weight: number; italic: boolean; pkg: string; file: string }[];
const EFFECT_PARAMS: Record<EffectType, { key: string; label: string; min: number; max: number; step: number; default: number | string }[]>;
const RENDERER_VERSION: string;                      // bump when pixels change; part of the chunk cache key
```
`renderFrame` is synchronous, deterministic and free of Node or DOM globals. Callers load what `collectRequests` lists first.

### @cut/audio
```ts
interface Pcm { sampleRate: number; channels: Float32Array[] }
interface PcmSource { read(assetId: string, o: { clean: boolean; from: number; to: number }): Promise<Pcm> } // 48 kHz stereo, silence outside the file
function mixSequence(p: Project, seqId: string, src: PcmSource, o: { music: 'full' | 'none'; stems?: boolean; range?: [number, number] }): Promise<{ master: Pcm; stems: Record<string, Pcm>; lufs: number; truePeak: number; gainDb: number; warnings: string[] }>;
function synth(gen: SynthClip['generator'], params: SynthClip['params'], seed: number, seconds: number): Pcm;
function bedGrid(params: SynthClip['params'], seconds: number): { bpm: number; beats: number[]; downbeats: number[] };
const BED_STYLES: { id: string; label: string; mood: string; bpm: number }[];
function loudness(pcm: Pcm): { integrated: number; truePeak: number; shortTerm: Float32Array; range: number };
function detectBeats(pcm: Pcm): { bpm: number; confidence: number; beats: number[] }; function detectOnsets(pcm: Pcm): number[];
function peaks(pcm: Pcm, perSecond: number): { min: number[]; max: number[] };
function encodeWav(pcm: Pcm): Uint8Array; function decodeWav(b: Uint8Array): Pcm;
```
Music bus ducking, loudness normalisation and the true-peak limiter are part of `mixSequence`.

### @cut/media
```ts
function ffmpeg(args: string[], o?: { signal?: AbortSignal; input?: Readable | Buffer; onProgress?(sec: number): void; capture?: 'stdout' }): Promise<Buffer>; // throws MediaError with a readable message
const tools: { ffmpeg: string; ffprobe: string };    // CUT_FFMPEG / CUT_FFPROBE override PATH
function probe(file: string, o?: { signal?: AbortSignal }): Promise<{ kind: Asset['kind']; video?: VideoInfo; audio?: AudioInfo; image?: ... }>;
function fingerprintFile(file: string): Promise<string>;
function importAsset(file: string, o?: { origin?: Asset['origin']; name?: string; signal?: AbortSignal }): Promise<Asset>;   // probes only, never copies
function buildDerived(asset: Asset, projectDir: string, o: { signal; onProgress }): Promise<Asset['derived']>; // proxy, audio.wav, waveform, thumbs
function frameAt(file: string, sec: number, o: { width?: number }): Promise<Buffer>;                    // PNG, exact frame, rotation applied
function openFrameReader(file: string, o: { width: number; height: number; fps?: Rational }): FrameReader; // sequential RGBA with random seek
function resolveFile(ref: FileRef, projectDir: string): string;
function detectScenes(...): Promise<{ t: number; score: number }[]>;
function analyzePicture(asset, projectDir, o): Promise<PictureAnalysis>;   // scenes, motion energy, faces, subject track, visible text, brightness
```
`ffmpeg` and `ffprobe` open plain media only. Playlists (DASH, HLS, ffconcat) are refused, because they make ffmpeg read other files or wait for ever. An input with an explicit `-f` is taken as CUT's own.
Wait for every helper process with `waitFor()`: it ends them with CUT, also when CUT is killed.
Start every browser with `browserOptions()`: it turns Chromium's sandbox on and leaves API keys out of its environment.

The derived proxy is constant frame rate, short GOP, H.264, longest side ≤ 1280, with timestamps equal to source seconds. A picture gets an upright `image.png` instead when the browser and the exporter would not show it the same way: formats one of them cannot open, and PNG or WebP with an orientation note.
Light copies of recordings over ten minutes are written in sections of two minutes and joined without encoding again; an interrupted import goes on behind the last whole section. `watchPicture` measures movement and shot changes in one decode, in parts of ten minutes.
On a Mac, decoding starts in hardware. Any error text from ffmpeg counts as a failure, because a hardware decoder that is lost partway leaves pictures out and still ends with status 0; CUT then decodes in software from that point.

### @cut/speech
```ts
const MODELS: ModelSpec[];  function modelStatus(id): ...;  function ensureModel(id, o): Promise<string>;
function transcribe(wav48: string, o: { assetId: string; lang?: string; diarize?: boolean; signal?; onProgress? }): Promise<Transcript>;  // word timings, confidence, fillers and repeats flagged
function importTranscript(src: string, format: 'srt' | 'vtt' | 'txt' | 'json', assetId, durationSec): { transcript: Transcript; problems: string[] };
function detectSpeech(wav): Promise<[number, number][]>;
function detectSounds(wav): Promise<{ label: string; t0: number; t1: number; score: number }[]>;       // laughter, applause, impacts, music…
function denoise(wavIn: string, wavOut: string, o: { strength: number }): Promise<{ applied: boolean; noiseFloorBefore: number; noiseFloorAfter: number }>;
function createNarrator(o?): Promise<Narrator | null>;   // Kokoro everywhere; macOS `say` as a fallback
function createWriter(o?: { provider?: 'local' | 'ollama' | 'anthropic' | 'none' }): Promise<Writer | null>;
```
All inference runs in a child process so a native crash or a long decode never takes the server down. It holds one recogniser at a time and gives the old one's memory back before it loads another. Long calls take `pieces`, a small store for finished parts, and skip what is in there. `beside: true` uses a second process; only `roomForTwo()` in `@cut/footage` decides that there is room for one (8 cores, 7 GB to spare, or `CUT_PARALLEL=1`).

### @cut/export
```ts
function renderSequence(o: { project; projectDir; sequenceId; settings: RenderSettings; outFile; signal; onProgress(p: { frame: number; total: number; stage: string; fps: number }): void }): Promise<RenderResult>;
function renderStill(o: { project; projectDir; sequenceId; frame; width?; format: 'png' | 'jpeg' }): Promise<Buffer>;
function mixToFile(o: { project; projectDir; sequenceId; music; outFile }): Promise<{ lufs; truePeak }>;
function exportKit(o): Promise<ExportRecord>;           // MP4 + clean mix + SRT/VTT + covers + post copy + source log + test plan + .cut + research
function inspectExport(file: string, expected): Promise<QaCheck[]>;  // decodes the finished file
function encoderInfo(): Promise<{ hardware: string | null; reason: string }>;
```
A see-through export leaves out the backdrop: a texture that fills the frame behind everything else, in the cut and in its openings. Sound is mixed in a process of its own, so the server keeps answering.
Rendering is split into chunks keyed by a hash of everything that affects their pixels. A chunk a crash left incomplete is drawn again. Finished chunks are reused after an interruption or an unrelated edit. Chunk boundaries always fall on the opening's handoff frame.

### @cut/director
```ts
interface Look { id; label; blurb; type: { hook: TextStyle; label: TextStyle; caption: TextStyle }; palette; framing; motion; sound }
const LOOKS: Record<string, Look>;
interface Recipe { destination; look: Look; voice; opening: string; captionPreset; captionY; pace: 'calm' | 'even' | 'quick'; bed: string | null; ending: 'hold' | 'loop' | 'question' | 'button'; hookPlacement }
function recipeFor(dest: Destination, idea: StoryIdea, ctx: StudioContext, o?: DirectOptions): Recipe;
class CutBuilder { ... }                               // places clips by seconds, returns valid sequences; see its header comment
function guardLine(line: string, facts: string[]): { ok: boolean; problems: string[] };  // numbers, outcomes and claims must appear in the facts
function writeLines(ctx, o): Promise<string[]>;       // writer with the guard, falling back to the caller's rule-based lines
function postCopy(ctx, idea, dest, facts): Promise<PostCopy>;  function testPlan(...): string[];
function assembleOpenings(...);                       // three variants of exactly `handoff` frames, one body
function checkCut(project, cut): string[];            // promise paid, safe areas, caption speed, contrast, gaps
function editNotes(project, cut): string[];           // the same for the cut as it is now, without what was settled when it was made
```

### @cut/website and @cut/footage
What could not be looked at in a recording stands in `asset.meta.skipped`, in sentences. `asset.meta.unheard` is set when nobody listened to it, for example because the speech models were missing; nothing may then claim that it has no speech.
Each exports `studio: Studio` (see `core/src/services.ts`) plus its own analysis:
```ts
// website
function analyzeSite(o: { url; projectDir; signal; onProgress; storageState?; mayChange? }): Promise<{ site: SiteSummary; captures: Capture[]; evidence: Evidence[]; notes; stopped? }>;
function recapture(o: { project; projectDir; captureIds?; mayChange?; ... }): Promise<{ captures: Capture[]; changes: { captureId; status; detail }[]; notes; stopped? }>;
// footage
function analyzeFootage(o: { assets: Asset[]; project; projectDir; signal; onProgress }): Promise<{ transcripts: Transcript[]; evidence: Evidence[]; analyses: Record<string, FootageAnalysis> }>;
```

A study of footage can be stopped anywhere: every stage is saved when it is done, long ones piece by piece in `unfinished.jsonl`, and a transcript on disk is used even when the project does not know about it yet. A second listen to unclear words may take 8% of the recording's length (90 s to 7 min); what is left over stands in `meta.skipped` and is taken up by “Study again” on the recording. Recordings over five minutes are looked at for faces by shot, speaker turn and movement, not at a fixed rate.
`brief.shows` is what the owner says silent clips show. It becomes one `quoted` evidence, and only the words themselves or the question in them are used.

Sites are only read: `policy.ts` decides about every request. On a local or private site nobody marked, a request that follows a press passes only when it is a plain file, repeats what the page had asked for by itself, or looks up what CUT typed; no list of words has to recognise it. The rules are applied by `browser.ts`, and `gate.ts`, `guard.ts` and `frames.ts` hold the same ones at the network, inside the page and on open sockets. A person can mark a site on this computer or the private network as a demo CUT may change; `mayChange` carries that permission as a function that is asked before every request, and deletions are refused all the same.
The permission is kept in `cut.sqlite` by project and origin (`DemoSites`), never in the project, so undo, versions, copies and folders from elsewhere cannot bring it back. `isLocalHost` in `@cut/core` is the one place that decides what counts as this computer or the private network.

### HTTP API
JSON unless noted. Errors are `{ error, hint? }` with a 4xx/5xx status. Bound to 127.0.0.1; requests with a foreign `Origin` or `Host` are refused.

```
GET    /api/health
GET    /api/events                                   SSE of ServerEvent
GET    /api/projects                                 ProjectSummary[]
POST   /api/projects                                 { name? } → ProjectPayload
GET    /api/projects/:id                             ProjectPayload
PATCH  /api/projects/:id                             { name?, brief?, brand? } → ProjectPayload
DELETE /api/projects/:id                             moves to trash
POST   /api/projects/:id/duplicate
POST   /api/projects/:id/patch                       PatchRequest → { rev, known? }   409 when baseRev is stale; an edit id that was seen before is not applied again
POST   /api/projects/:id/undo | redo                 → ProjectPayload
GET    /api/projects/:id/versions                    VersionInfo[]     POST { label } creates one
POST   /api/projects/:id/versions/:v/restore         → ProjectPayload
GET    /api/projects/:id/versions/:v                 { project }       for comparison
POST   /api/projects/:id/site                        { url } → Job
POST   /api/projects/:id/recapture                   { captureIds? } → Job
GET    /api/projects/:id/demo-sites                  { demoSites }     sites CUT may change; PUT { url, allow } → { demoSites, stopped }, which answers a withdrawal once no work uses it any more
POST   /api/projects/:id/media                       multipart upload, or { paths: string[] } to reference files in place → Job
POST   /api/projects/:id/assets/:a/relink            { path } → Asset
POST   /api/projects/:id/assets/:a/listen            studies a recording again, parts that were left out included → Job
POST   /api/projects/:id/transcripts/:t              { words? | import?: { format, text } } → Transcript
POST   /api/projects/:id/ideas                       { refresh?: boolean } → Job
POST   /api/projects/:id/make                        MakeRequest → Job
POST   /api/projects/:id/cuts/:c/opening             { variantId } → ProjectPayload      switch
POST   /api/projects/:id/cuts/:c/openings/render     { variantIds?, quality } → Job
POST   /api/projects/:id/render                      { sequenceId, cutId?, settings } → Job
GET    /api/projects/:id/cuts/:c/checks               { notes }: what is worth a look in the edit as it is now
GET    /api/projects/:id/exports                     ExportRecord[]
POST   /api/projects/:id/exports/:e/reveal           opens the folder in Finder / file manager
GET    /api/projects/:id/still?seq=&f=&w=            image/jpeg, exact composed frame
GET    /api/projects/:id/mix?seq=&music=             audio/wav, the actual mix (ETag = content hash)
GET    /api/projects/:id/assets/:a/frame?t=&w=       image/jpeg
GET    /api/projects/:id/files/*                     files inside the project folder, with Range
GET    /api/projects/:id/assets/:a/original          the original, with Range
POST   /api/projects/:id/chat                        { text, sequenceId } → ChatProposal
POST   /api/projects/:id/research                    { action: 'now' | 'freeze' | 'unfreeze' | 'import' | 'off', ... } → Job; now + newProjects decides for new projects too
GET    /api/projects/:id/research                    ResearchSnapshot
GET    /api/projects/:id/live/suggestions?sequenceId=    moments where a viewer could take over
POST   /api/projects/:id/live                        { sequenceId, exportId?, checkpoints?, publicDemo? } → Job; player at /live/<id>/
POST   /api/projects/:id/references                  learn a look from one to three videos → Job
POST   /api/projects/:id/looks/:l/apply              style an undoable copy of a cut
GET    /api/looks   PUT | DELETE /api/looks/:l       the look library
GET    /api/insights/*   POST /api/projects/:id/insights/{levels,alternate,versions}
GET    /api/jobs?project=                            Job[]
POST   /api/jobs/:id/cancel | resume | pause
GET    /api/browse?path=                             folders and media files, for the local file picker
GET    /api/setup/models   POST /api/setup/models/:id   status, download → Job
GET    /api/setup/writer   POST /api/setup/research     who suggests wording and what it is sent; { newProjects }
GET    /fonts/:family/:weight/:style                 the font files listed in FONTS
```

## Capture timing

The website studio films in virtual time: page timers, `requestAnimationFrame`, CSS and Web Animations advance only when CUT steps them, so every shot is frame-accurate, repeatable and sharp at 3× density. A capture stores only frames that differ. Cursor, touch rings, camera moves and highlights are composition data, not pixels in the capture, so they stay editable.

## Keeping projects whole

- **Locks** are checked twice: the edit functions refuse to touch locked clips, and `assertLocksKept` (`@cut/core`) compares what a locked part shows and plays before and after, through nested timelines, captures, files, tracks and buses. The page runs it before showing an edit, the server before saving one. Only a person may take a lock off, and may mute, solo or hide things without doing so.
- **Links**: cutting a shot in two gives the right half, with its sound, a link of its own. A track never has two clips of one link, unless a person linked them.
- **Unsaved edits** wait in the page and in the browser's storage. After a conflict an edit is replayed only if the same things still stand in the places it counts on; otherwise its recipe runs again on the new project, so recipes look things up by id.
- **Originals that change on disk** are marked `changed`. Previews and drafts keep using the working copies; other renders are refused until a person chooses a version, because picture and sound would come from different files.

## Testing

`npm test` (fast), `npm run test:integration` (ffmpeg, browser, models), `npm run test:acceptance` (full exports of the acceptance films). Fixtures live in `fixtures/` and production code must not mention them.
