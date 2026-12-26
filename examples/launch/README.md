# CUT launches CUT

Two films about CUT, made with CUT, from material it filmed and exported itself.

```bash
node examples/launch/make.ts            # everything, from an empty home
node examples/launch/make.ts --films    # only the films, from the last shoot
```

It needs what CUT needs: the browser, ffmpeg and the speech models (`./cut setup`). Everything it writes goes to `.cut-test/launch/`; the films are in `final/`, with subtitles, covers, source logs, the editable `.cut` files and `checks.txt`. It uses its own data folder and two ports, 4938 for CUT and 3000 for the sample page. If one is in use, it stops and says so; `CUT_LAUNCH_PORT` and `CUT_LAUNCH_SITE_PORT` choose others.

| File | What it does |
|---|---|
| `server.ts` | Builds the studio, starts the real server on a clean home, talks to its API |
| `take.ts` | The camera: films the studio one picture at a time while the page's clock stands still in between |
| `shoot.ts` | The shoot: an address is typed, a recording is dropped next to it, stories are ticked, the button is pressed; then the openings and the editor |
| `material.ts` | Gathers takes and exported files in a CUT project, with rights, test marks and evidence |
| `vertical.ts` | “Now you can”, 1080 × 1920, 28 s |
| `film.ts`, `space.ts` | “The splice”, 1920 × 1080, 55 s |
| `cutting.ts` | Timeline, type and the splice, shared by both |
| `live.ts` | The live version of the film, and a browser that takes over in it |
| `check.ts` | Decodes, measures and transcribes the finished files |

## What is real

- Every interface on screen is the studio of this checkout, doing what it shows. The address goes through the real form, the recording through a real file drop, and the cuts are made by the jobs those start.
- Finished videos on screen are the files CUT exported in that run, with their own sound. Before and after come from one file and are not levelled against each other afterwards; `check.ts` measures them.
- The splice, the room, the camera and the card that is carried to the drop field are staging.

## What is changed

- Waiting is left out. Reading both sources and making three cuts takes some minutes; the real times are in `rushes/rushes.json`.
- The stories are ticked by hand. In a project with a page and a recording, CUT’s own choice of three can come from one of the two.
- The last video of the vertical film is a second export of the same cut, without captions in the picture, because CUT may put them where the splice runs. The film writes the line itself.
- The tall window at the start of the vertical film is a second visit to the same screen. The project it starts is put in the trash.
- The sample page (Commonday) and the recording are test fixtures: an invented product, a drawn person, computer voices. The end of the film, the post text and the source logs say so.

## The live version

`make.ts` ends by making a CUT Live version of the horizontal film through CUT’s own route. It stops before the last friend is chosen and hands the real page to the viewer. A browser then plays it, tries something the film does not do, chooses Sam, and waits until the film has gone on and ended. Pictures of that are in `proof/`. To watch it yourself, start CUT with `CUT_HOME=.cut-test/launch/home ./cut`, start the sample page with `node -e "import('./fixtures/serve.mjs').then(m => m.serve('commonday', { port: 3000 }))"`, and open the live version from the project “CUT launch”.
