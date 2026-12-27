# Examples

Everything here was made by CUT, through its own server, from test material: an invented product page, drawn people and computer voices. Nothing was chosen or corrected by a person, except in `launch`, whose README says what was.

| Folder | From | What is in it |
|---|---|---|
| [website](website) | One address | A TikTok, a Reel and a Short from three different stories, and the TikTok with each of its openings |
| [footage](footage) | Two dropped recordings of a repair | The same |
| [together](together) | The address, and a recording of the person who made the page | Three cuts in which one explains the other |
| [more](more) | A page with nothing to press; five clips in which nobody speaks | One cut from each |
| [launch](launch) | The studio itself | CUT launches CUT: a vertical cut and a horizontal film, and how they were made |
| [recordings](recordings) | | The test recordings. Drop them into CUT to try the footage half |
| [research](research) | Public news data | Two research snapshots from 26 December 2026 |

## Try them

- **Open a project.** On CUT's home screen, press **Open a .cut file** and choose `website/tiktok.cut`. It opens with its website shots, its openings and every track. `footage/tiktok.cut` names its recordings without containing them; link `recordings/repair/IMG_2041.mp4` when CUT asks.
- **Make your own.** Drop the files of `recordings/repair` into CUT. For the website half, start the sample page and paste `localhost:4811`:

```bash
node fixtures/serve.mjs
```

- **Make all of it again**, which takes about a quarter of an hour on four cores:

```bash
node examples/make.ts
```

## Research snapshots

A snapshot keeps what was found, when, and what it changed, so a cut can be made again from the same findings. These two are real: the news coverage was fetched from GDELT on the day they carry. They were made in a network that reaches no other trend source, so the rest is marked as cached examples or left for you to import. Read `mode`, `retrievedAt` and `limitations` first. They are already old when you read this, and CUT would say so.
