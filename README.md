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
- [Examples: finished cuts, projects to open, recordings to try](examples)
- [What works, with proof](docs/FEATURES.md)
- [How it is built](docs/ARCHITECTURE.md)
- [Progress and what to check on a Mac](PROGRESS.md)
- [The original brief](docs/BRIEF.md)

## What leaves your computer

Your footage, transcripts and projects stay here unless you turn on one of these:

- **Research** is off. When you turn it on for a project, CUT sends everyday topic words and the country, if you set one, to public sources, and shows them first. New projects follow only if you say so, under Setup. The first check downloads about 250 MB of public news data.
- **The Claude writer** needs your own key. It gets facts and lines of your project, with quotations from recordings and pages. So does an Ollama you run on another computer. A confidential project uses neither.

Filming a website loads it as any browser would, so its pictures, fonts and trackers may be fetched from other addresses. Setup and the first start download programs and models.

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
