# CUT build progress

**Resume here.** Read `docs/BRIEF.md` (what the user asked for, verbatim), `docs/ARCHITECTURE.md` (contracts), then this file. Working branch: `claude/admiring-meitner-jtood3`.

Target machine: Apple Silicon Mac, 48 GB. Build machine: Linux container, 4 CPU cores, no GPU, restricted network. Anything that can only be checked on the Mac is listed under "Needs checking on the Mac".

## Status

| Area | State | Proof |
|---|---|---|
| Project format, timing, edits, history (`core`) | working | `npx vitest run --project unit packages/core` |
| Frame renderer (`renderer`) | working; 3D scene in progress | unit tests + Node/Chromium pixel comparison |
| Mixer, procedural sound, loudness (`audio`) | working, nobody has listened yet | 70 unit, 14 integration tests |
| Media, chunked resumable export, export kit (`media`, `export`) | working | 58 integration tests; numbered-frame and flash/beep checks |
| Transcription, speakers, narration, denoise, local writer (`speech`) | working | 107 unit, 8 integration tests |
| Website understanding, exploring, filming (`website`) | working | 118 unit, 27 integration tests |
| Website studio: stories and directing | working from the UI: pasted URL → TikTok, Reel, Short, all checks pass; critique and polish running | 26 Dec, `localhost:4811` fixture |
| Footage studio: analysis, stories, directing (`footage`) | working from the UI: dropped files → TikTok, Reel, Short, all checks pass; critique and polish running | 26 Dec, first video 3 min after the drop, all three in 6 min on 4 busy cores |
| Directing kit: looks, recipes, builder, fact guard (`director`) | working | 67 unit tests, real MP4 |
| Research (`research`) | working, GDELT proven live | `packages/research/NOTES.md` |
| Insights: imports, retention, one-change alternates (`insights`) | package works; no routes or UI yet | 75 unit, 5 integration tests |
| Direction by chat (`assist`) | works through the API; no UI yet | `packages/assist/test` |
| Server (`server`) | working | 51 unit tests, crash recovery |
| Studio shell (`apps/studio`) | working | driven in Chromium against the real server |
| Editor (`apps/studio/src/editor`) | finishing | |
| Launch films, 3D (`film`), CUT Live (`livekit`, `apps/live`) | **in progress** | |
| Combined projects (`combined`) | not started; needs both studios | |

## Next steps, in order

1. DONE: both studios make real exports from the UI. Repeat with `./cut start --port 4790`, `node fixtures/serve.mjs`, `node fixtures/footage/make.mjs all`.
2. `combined` studio, insights routes and UI (retention overlay in the editor), chat panel in the editor.
3. Long-form: batch selects, excerpts linked to a master, multicam, looks learned from references, translations.
4. Graph editor, node editor, colour scopes, version comparison with pictures.
5. Acceptance films, failure tests, adversarial review, feature matrix, user guide.

## Verified facts about the toolchain (measured here)

- `sherpa-onnx-node` must stay on **1.13.8**: 2.x removed the bundled phonemiser and Kokoro crashes without it.
- Parakeet TDT 0.6b v3 (int8): 10 s of speech in 0.7 s on 4 cores, punctuated, token timestamps and log-probabilities.
- Kokoro English: about 0.7× real time on 4 cores.
- `node-llama-cpp` 3.22.5 with Qwen3-4B-Instruct-2507 Q4_K_M: four grounded hooks as schema-constrained JSON in 10 s on CPU. Models come from Docker Hub's official `ai/` registry (plain HTTPS), because Hugging Face is blocked in the build container.
- Skia canvas to x264 at 1080×1920: large shadow blurs cost about 75 ms per frame, so shadows must be cached.
- `playwright` is pinned to **1.63.0** to match the Chromium in the build container.
- Reachable research source from the container: GDELT through `storage.googleapis.com/data.gdeltproject.org`. Wikimedia, Hacker News, Google News and Reddit are blocked here and need checking on the Mac.

## Commands

```
npm install            # Node 22.18+ runs the TypeScript directly; keep syntax erasable (no enums, no parameter properties)
npm run typecheck
npm test
```

## Needs checking on the Mac

- `./cut` from a clean clone; `CUT.command` from Finder; Homebrew installing Node or ffmpeg; browser opening.
- `./cut doctor` names `h264_videotoolbox`; an export made with it passes its checks and plays in QuickTime. HEIC photos import, and a portrait photo straight from an iPhone is upright in the preview and in the finished MP4.
- During an export, `pmset -g assertions` lists `caffeinate`; once the last job has ended it no longer does.
- After `kill -9` of the server during an import, no `ffmpeg` keeps running. With eight CUT tabs open in one Chrome window, every tab still loads.
- Native Apple Silicon builds of sherpa-onnx, llama.cpp (Metal) and @napi-rs/canvas load.
- `node packages/research/test/live-run.ts website all` (Wikipedia, Hacker News, Google News are blocked in the build container).
- Listen to the ten beds, the taps and the narration voices. They were judged only by measurement.
- One real public website, one real phone video, one real podcast.
- Safari (preview only; Chrome is the tested browser).
