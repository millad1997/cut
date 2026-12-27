# CUT launches CUT

Two films about CUT, made with CUT, from material it filmed and exported itself.

```bash
node examples/launch/make.ts            # everything, from an empty home
node examples/launch/make.ts --films    # only the films, from the last shoot
```

It needs what CUT needs: the browser, ffmpeg and the speech models (`./cut setup`). Everything it writes goes to `.cut-test/launch/`; the films are in `final/`, with subtitles, covers, source logs, the editable `.cut` files and `checks.txt`. It uses its own data folder and two ports, 4938 for CUT and 3000 for the sample page. If one is in use, it stops and says so; `CUT_LAUNCH_PORT` and `CUT_LAUNCH_SITE_PORT` choose others.

| File | What it does |
|---|---|
| `server.ts` | Builds the studio, makes the test recording, starts the real server on a clean home, talks to its API |
| `take.ts` | The camera: films the studio one picture at a time while the page's clock stands still in between |
| `shoot.ts` | The shoot. First visit, in a window shaped like a phone: an address is typed, a folder dropped, “Make my cuts” pressed, the first finished video played. Second visit, on a laptop: the same two inputs, three stories ticked, three videos played. Then the openings and the editor |
| `material.ts` | Gathers takes and exported files in a CUT project, with rights, test marks and evidence; finds where a finished video shows its source |
| `vertical.ts` | “From this”, 1080 × 1920 |
| `film.ts`, `space.ts` | “The splice”, 1920 × 1080 |
| `cutting.ts` | Timeline, type and the splice, shared by both |
| `live.ts` | The live version of the film, and two browsers that take over in it |
| `check.ts` | Decodes, measures and transcribes the finished files |

## What is real

- Every interface on screen is the studio of this checkout, doing what it shows. The address goes through the real form, the folder through a real drop, and the cuts are made by the jobs those start.
- Finished videos on screen are the files CUT exported in that run, with their own sound and under their own file names.
- Where the splice crosses a finished video, what lies behind it is the page or the recording at the very moment the video shows, placed by the numbers in CUT's own edit (`under` in `material.ts`). One exception: in the opening of the vertical film the finished Reel gives way to the first seconds of the recording, her false start, with her head where it was.
- The person in the recording repairs her speaker. CUT did not clean the sound; it found the hum, its cause and the clean result in a minute of footage and put them next to each other. Both films say so. Before and after come from one file and are not levelled against each other: both play 3.5 dB quieter than in that file, so that the limiter treats them alike; `check.ts` measures them, also through the band a phone speaker plays.
- The splice, the room, the camera, and the picture of the folder that is carried to the drop field are staging.

## What is changed

- Waiting is left out or told faster, and the films say how long it took on this computer. All real times are in `rushes/rushes.json`.
- In the horizontal film three stories are ticked by hand, to show that this can be done. In the vertical film nothing is chosen: the button is pressed as it stands.
- The last line of each film comes from a second export of the same cut, without captions in the picture, because CUT put them where they suit that video. The films write the line themselves.
- The sample page (Commonday) and the recording are test fixtures: an invented product, a drawn person, computer voices. The end of both films, the post texts and the source logs say so. The hum in the recording is made with upper harmonics (`buzz` in `fixtures/footage/lib.mjs`), as a rectifier hum has, so that small speakers play it as loudly as the music.

## The live version

`make.ts` ends by making a CUT Live version of the horizontal film through CUT’s own route. It stops before the last friend is chosen and hands the real page to the viewer. One browser then plays it, tries something the film does not do, chooses Sam, and comes back to a film that already shows the same answer. A second one presses Continue without choosing him and sees the film do it. Pictures and notes of that are in `proof/`. To watch it yourself, start CUT with `CUT_HOME=.cut-test/launch/home ./cut`, start the sample page with `node -e "import('./fixtures/serve.mjs').then(m => m.serve('commonday', { port: 3000 }))"`, and open the live version from the project “CUT launch”. Without those two running, the live page cannot be shown; a copy of the folder given to somebody else uses a guided recording instead, and says so.
