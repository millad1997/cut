# CUT build progress

**Resume here.** Read `docs/BRIEF.md` (what the user asked for, verbatim), `docs/ARCHITECTURE.md` (contracts), then this file. What works and how it was proven is in `docs/FEATURES.md`. Working branch: `claude/admiring-meitner-jtood3`.

Target machine: Apple Silicon Mac, 48 GB. Build machine: Linux container, 4 CPU cores, no GPU, restricted network.

## Status

Both halves work from the interface to finished files, alone and together. Everything in the brief is built except what is listed under "Not built" and "Partial" below.

| Milestone | Website | Footage |
|---|---|---|
| Input to three finished cuts, one button | done | done |
| Six ideas, openings with one shared body, export kit, research | done | done |
| Editor, direction by chat, retention, playbook | done, shared | done, shared |
| Premium piece | launch film, loop, stills, CUT Live | long recordings, selects, angles, longer pieces |
| Both in one project | done | done |
| Acceptance films | date picker with one, none and several dates; page without controls | repair, silent folder, noisy room, library of clips |
| CUT launches CUT | `examples/launch` | `examples/launch` |

## Working commands

```bash
./cut                      # install what is missing, build, open
./cut doctor               # what is ready and what is not
npm run typecheck
npm test                   # fast
npm run test:integration   # ffmpeg, browser, models
npm run test:acceptance    # finished films, about 20 minutes on 4 cores
node examples/make.ts      # every example export again, about 15 minutes
node examples/launch/make.ts
```

Test sites: `node fixtures/serve.mjs` (ports 4811 to 4813). Test recordings: `node fixtures/footage/make.mjs all`.

## Partial

- Platform trend tools (TikTok Creative Center, Creator Search Insights, Instagram, YouTube Studio): by import only. They have no open interface.
- Wikipedia, Hacker News, Google News and trend roundups: written and tested against local copies of their formats; blocked in the build network. GDELT was run live.
- Faces, laughter and reframing: tested on drawn people and computer voices only.
- Matching clips from a library: by file name and tags. CUT cannot tell what a picture shows.
- Colour: one set of lift, gamma and gain for all channels.
- CUT Live: one moment is tested end to end from the interface, several moments through the API.

## Not built

- Connecting a platform account for analytics. Numbers come in by file, pasting or hand.
- Drawing mask shapes by hand. Shapes, SVG paths and mattes from other clips work.

## Known small faults and what would help next

- A short interjection over noise can be misheard ("Oh he, oh wow"). The transcript panel corrects it, and the checks name unclear words.
- When a page does not carry the length asked for, the cut is shorter and says so.
- Listening to a long recording waits until its light copy is made. Starting as soon as the sound is out of the file would save the most time on a fast computer (`packages/server/src/pipelines/media.ts`).
- Projects studied before 26 December 2026 keep their older face matching until **Study again** is used on the recording.

## Needs checking on the Mac

Nothing here could be tried in the cloud. In this order:

1. `./cut` from a clean clone, then `CUT.command` from Finder. Homebrew installs Node or ffmpeg after asking; the browser opens.
2. `./cut doctor` names `h264_videotoolbox`. An export made with it passes its checks and plays in QuickTime. `npx vitest run --project integration packages/media/test/hardware.int.test.ts packages/export/test/apple.int.test.ts` runs there.
3. The Apple Silicon builds of sherpa-onnx, llama.cpp (Metal) and @napi-rs/canvas load. `./cut setup --writer large` for the 30B writer.
4. **Watch and listen.** Nobody has seen a film at normal speed or heard the beds, taps and voices. Everything was judged from decoded frames, transcripts and measurements.
5. The hardware path of long recordings: the light copy is made in sections of two minutes, and with 8 cores and 7 GB free CUT listens and watches at the same time.
6. One real public website, one real phone video, one real podcast, one real two-camera recording.
7. HEIC photos import; a portrait photo from an iPhone is upright in the preview and in the MP4.
8. During an export `pmset -g assertions` lists `caffeinate`, and no longer once the last job has ended. After `kill -9` of the server during an import no `ffmpeg` keeps running.
9. `node packages/research/test/live-run.ts website all` for the sources that are blocked in the build network.
10. Safari: preview only. Chrome is the tested browser.
11. The Claude writer with a real key, and Ollama. Both were tested against stand-ins.

## Facts about the toolchain, measured here

- `sherpa-onnx-node` must stay on **1.13.8**: 2.x removed the bundled phonemiser and Kokoro crashes without it.
- `playwright` is pinned to **1.63.0** to match the Chromium in the build container.
- `tar` is overridden to 8.x, because `cmake-js` asks for a version with known holes. Only a source build of llama.cpp uses it.
- Models come from GitHub releases and Docker Hub's `ai/` registry, because Hugging Face is blocked in the build container.
- Parakeet TDT 0.6b v3 (int8): 10 s of speech in 0.7 s on 4 cores. Kokoro English: about 0.7× real time.
- Qwen3 4B on a CPU can take more than a minute for one answer. CUT waits 40 s per answer and 90 s per job, then uses its own wording (`packages/server/src/patience.ts`).
- Large shadow blurs cost about 75 ms per frame in Skia, so shadows are cached.

## Rules that are easy to break

- Node 22.18+ runs the TypeScript directly: no enums, no parameter properties, `.ts` in imports.
- Fixtures never leak into production code. No product names, selectors or shot orders.
- On a local site nobody marked as a demo, a press asks the network for nothing new (`packages/website/src/policy.ts`). Three rounds of attacks showed that lists of words cannot replace this rule.
- Recordings are named in a `.cut` file, never included. They hold more than the cut shows.
- Tests use `CUT_WRITER=none`.
