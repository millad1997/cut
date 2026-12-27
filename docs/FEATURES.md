# What works, with proof

Checked on 26 December 2026 in a Linux container (4 CPU cores, no GPU). **Working** means a test or an exported file proves it. **Partial** means it works with the limit named. **Not built** means exactly that.

Nobody has yet listened to or watched the films at normal speed: every judgement of sound and motion here comes from decoded frames, transcripts, waveforms and measurements. All test footage is generated. Real phone video, a real podcast, a real public website and a Mac are still to be tried; see [PROGRESS.md](../PROGRESS.md).

Tests: `U` = `npm test`, `I` = `npm run test:integration`, `A` = `npm run test:acceptance`.

Finished files to look at are in [`examples/`](../examples): three cuts from an address, three from recordings, three from both, the openings of two of them, two harder sources, and the films CUT made about itself. `node examples/make.ts` makes them again.

## The two halves

| | Website | Footage | Proof |
|---|---|---|---|
| Start from one input alone | Working | Working | A `website.test.ts`, `footage.test.ts` |
| Both in one project | Working | Working | I `packages/combined/test/studio.int.test.ts` |
| Same project browser, controls, versions, feedback, rendering | Working | Working | U `apps/studio/test`, `packages/server/test` |
| One button, no questionnaire | Working | Working | A |
| Up to six ideas, weak ones rejected with a reason | Working. Three to six, depending on the page | Working. Three to six, depending on the footage | A |
| TikTok, Reel and Short from three stories | Working. `examples/website` | Working. `examples/footage` | A: different ideas, looks, copy and pictures |
| An unrelated website and recording in one project: neither is left out | Working | Working | U `pipelines.test.ts` |
| Any idea for any platform, or all nine, in one run | Working | Working | U `pipelines.test.ts` |
| Alternative openings, one shared body | Working. Three | Working. Two or three; some talk stories have no honest third | A: decoded frames after the handoff are identical |
| First video playable while the rest are made | Working | Working | U `pipelines.test.ts` |
| Cancel, pause, resume after a crash | Working | Working | U `crash.test.ts`, `jobs.test.ts`; I `render.int.test.ts` |
| MP4, clean mix, SRT, VTT, covers, post text, search phrases, `.cut`, source log, test plan | Working | Working | A; I `kit.int.test.ts` |
| Open an exported `.cut` again, also on another computer | Working | Working. Recordings are linked again by their contents | U `packages/export/test/open.test.ts`; I `open-cut.int.test.ts` |
| Reopen a project, correct one caption, export again, locked parts identical | Same code | Working | A `reopen.test.ts` |
| 6-second loops, 45 to 90 seconds, custom lengths | Working. When the page does not carry the length asked for, the cut is shorter and says why | Working. Talk is not squeezed into six seconds | A `lengths.test.ts` |
| Horizontal | Working: launch films | Working: longer pieces | I `film`, `longform`; `examples/launch` |
| A page or folder with little to work with | Working: static page | Working: silent folder | A |
| Outcome changes, words change | Working: zero dates never claims success | Working: a corrected diagnosis is never left standing | A |

## Understanding the source

| | Website | Footage | Proof |
|---|---|---|---|
| Finds what is there without being told | Working: controls, counts, outcomes, contrasts | Working: stories from speech, sound and picture | I `website.int.test.ts`; A |
| Evidence before words, with location | Working | Working | U `facts.test.ts` |
| Isolation and safety | Working: read-only on every host, separate browser. On a local site nobody marked as a demo, a press asks the network for nothing new | Working: originals never changed, and never put into a file that is passed on | I `safety.int.test.ts`; U `policy.test.ts`, `security.test.ts` |
| Exact capture / exact timing | Working: virtual time, 3× density | Working: rotation, variable frame rate, offsets, HDR tags | I `media.int.test.ts`, `website.int.test.ts` |
| Transcription, speakers, fillers, uncertainty | | Working. English is best tested; 25 languages supported by the model | I `speech.int.test.ts` |
| Faces, subject tracking, vertical reframing | | Partial: tested on drawn people only | I `packages/footage/test/studio.int.test.ts` |
| Clips from your library where they are spoken of | | Partial: by file name and tags, and the cut says so. CUT cannot tell what a picture shows | U `broll.test.ts`; A `library.test.ts` |
| Conservative noise reduction | | Working: up to 12 dB in a copy, declined where it would harm; left alone where the noise is the story | A `noise.test.ts` |
| Laughter, applause, hum, silence | | Partial: hum and silence proven; laughter found but does not start a story by itself | I |
| Refilm when the site changes, flag changed claims | Working | | A |
| Separate layers of the page in 3D | Working, checked against the real screenshot | | I `packages/film/test/plan.int.test.ts` |

## Films and long pieces

| | Website | Footage | Proof |
|---|---|---|---|
| Premium piece | Working: launch film, hero loop, campaign stills | Working: full recording, cleaned up and reversible, with chapters | I `film`, `longform` |
| Batch | Refilm and remake | Working: selects from an episode, approve, swap, nudge | U `longform.test.ts` |
| Several sources | One demonstration per cut | Working: multicam by sound, stories from several files | U `packages/footage/test/long` |
| CUT Live | Working: hands over the real page and returns; labelled recording when it cannot | Not applicable | I `loop.int.test.ts` |
| Looks learned from references | Working | Working | I `measure.int.test.ts` |
| Subtitle translation | | Working through the local writer, marked for review | U |

## Research and results

| | State | Proof |
|---|---|---|
| Research now, freeze, privacy, why this cut, rejected trend, evergreen comparison | Working | U `packages/research/test` |
| A live public source end to end | Working: GDELT news coverage | I `live.int.test.ts` |
| Wikipedia, Hacker News, Google News, trend roundups | Partial: tested against local copies of their formats, blocked in the build network | U `providers.test.ts` |
| YouTube Data API | Partial: needs your key, tested against a stand-in | U |
| TikTok Creative Center, Creator Search Insights, Instagram, YouTube Studio | By import: links, notes, CSV, screenshots you confirm. They have no open interface | U |
| Analytics import, definitions, missing stays missing | Working. No real platform export was available to try | U `import.test.ts` |
| Retention over the timeline, two explanations, one-change alternates | Working for both halves | I `alternates.int.test.ts` |
| Like-for-like comparison, uncertainty, playbook, consent across brands | Working | U `packages/insights/test` |
| Connecting a platform account | Not built | |

## Editor

| | State | Proof |
|---|---|---|
| Multitrack, stepping, scrubbing, trims, snapping, ripple, split, roll, slip, nested timelines, locks, waveforms, shortcuts, undo, autosave, crash recovery | Working | U `core`, `apps/studio/test/editor`; I `editor.int.test.ts` |
| Transcript editing, subtitle correction, speaker names | Working | I `editor.int.test.ts` |
| Direction by chat, previewed and undoable | Working for a fixed set of requests; the local writer handles unusual wording | U `packages/assist/test` |
| Keyframes, Bézier, springs, motion paths, graph editor, node editor, expressions | Working | U, I |
| Colour controls and scopes | Partial: one set of lift, gamma and gain for all channels | I |
| Version comparison with pictures, comments | Working | I |
| Mixer, ducking, loudness, stems, cue sheet, rights per destination | Working | U `packages/audio/test`; I `sound.int.test.ts` |
| Generated music and effects | Working by measurement; needs your ears | I `measured.int.test.ts` |
| Drawing mask shapes by hand | Not built | |

## Output

| | State | Proof |
|---|---|---|
| 1080×1920 H.264/AAC, up to 4K, 24 to 60 fps, square, horizontal | Working on the CPU | I `render.int.test.ts` |
| WebM, GIF, PNG sequence, transparency, ProRes 4444 | Working | I |
| Finished parts reused, renders resume | Working | I |
| VideoToolbox on Apple Silicon | Built, never run: no Mac was available | I `hardware.int.test.ts` runs on a Mac |
| Automatic checks of the finished file | Working | I `inspect.int.test.ts` |

## Depends on something outside CUT

| What | When |
|---|---|
| Internet, once | Downloading models and the browser |
| Internet, if you turn it on | Research |
| Your Anthropic key, if you choose it | The Claude writer. Untested against the live service |
| Nothing else | Everything else runs on your computer |
