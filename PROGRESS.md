# CUT build progress

**Resume here.** Read `docs/BRIEF.md` (what the user asked for, verbatim), `docs/ARCHITECTURE.md` (contracts), then this file. Working branch: `claude/admiring-meitner-jtood3`.

Target machine: Apple Silicon Mac, 48 GB. Build machine: Linux container, 4 CPU cores, no GPU, restricted network. Anything that can only be checked on the Mac is listed under "Needs checking on the Mac".

## Status

| Milestone | Website | Footage |
|---|---|---|
| Shared project format, timing, edits, history | written, typechecks | same code |
| M1 First real MP4 from the UI | in progress | in progress |
| M2 Six ideas, three platform edits, openings, research, export kit | not started | not started |
| M3 Editor depth, chat edits, insights and retention, playbook | not started | not started |
| M4 Premium film, CUT Live / long-form, multicam, looks from references, combined projects | not started | not started |
| M5 Acceptance films, failure tests, review, docs | not started | not started |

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

- VideoToolbox encoding, native Apple Silicon binaries, `./cut` one-command start, Homebrew bootstrap.
