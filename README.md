# CUT

Paste a website or drop in footage, press one button, and get finished short videos made from your own source. CUT runs on your computer. It never posts anything.

## Start

```bash
./cut
```

The first run installs what is missing (it asks before using Homebrew), downloads the speech models, builds the app and opens it at `http://127.0.0.1:4747`. On macOS you can double-click `CUT.command` instead.

If you downloaded CUT as a ZIP rather than with `git clone`, macOS refuses to open `CUT.command` the first time. Allow it in System Settings, Privacy & Security, with **Open Anyway**, or start with `bash cut` in Terminal, in CUT's folder.

| | |
|---|---|
| Needs | macOS 14 or later on Apple Silicon (15 or later recommended, because Homebrew has ready-made ffmpeg and Node for it), or Linux. Node 22.18+, ffmpeg. 16 GB of memory; 32 GB or more for the large local writer. |
| Disk | About 1.5 GB for speech, 2.5 GB for the small writer, 19 GB for the large one (optional). |
| Check the installation | `./cut doctor` |
| Better writing on a 32 GB+ Mac | `./cut setup --writer large` |

Projects are kept in `~/CUT`, models in `~/.cut/models`. Set `CUT_HOME` or `CUT_MODELS` to move them.

## Documentation

- [User guide](docs/GUIDE.md)
- [What works, with proof](docs/FEATURES.md)
- [How it is built](docs/ARCHITECTURE.md)
- [Progress and what to check on a Mac](PROGRESS.md)
- [The original brief](docs/BRIEF.md)

## What leaves your computer

Nothing, unless you turn it on. Research is off for new projects. When you use it, CUT sends only everyday topic words, which it shows you first. The Claude writer is optional and needs your own key. Everything else (filming, transcription, narration, writing, editing, rendering) happens locally.

## Tests

```bash
npm test
```

```bash
npm run test:integration
```

```bash
npm run test:acceptance
```
