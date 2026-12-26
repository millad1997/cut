# Using CUT

## Start

```bash
./cut
```

CUT opens in your browser. Leave the terminal window open while you work; Ctrl-C stops it. Your projects stay in `~/CUT`.

While CUT works, it keeps a Mac from falling asleep by itself. Closing the lid still puts it to sleep, and the work waits until you open it again.

## From a website

1. Paste an address into **Paste a website**. Pages on your own computer work, for example `localhost:3000`.
2. CUT opens the page in a separate, empty browser, tries what it does, and films it. It never logs in, and it stays on the site you gave it.
3. Press **Make my cuts**.

**On your own computer or network, the page's buttons really work.** For `localhost` and private addresses, CUT may press any button it finds, and the page may save, change or delete data. Give it a copy with sample data, never a live admin page.

On public sites CUT stops ordinary requests that would post, buy or delete something. It cannot yet stop messages a page sends over a live connection, such as a chat box. The page also loads its pictures, fonts and trackers from other addresses, as in any browser, so CUT’s visit can show up in its statistics.

If the page needs a login, CUT stops and says so.

## From footage

1. Drop files or a folder on **Drop in footage**, or press **Browse**. Browse uses files where they are. Dropping makes a copy, because a browser cannot tell CUT where a dropped file lives.
2. CUT listens, watches and looks for complete stories. Clips without sound work too.
3. Press **Make my cuts**.

Your originals are never changed.

## Both in one project

Add footage to a website project, or a website to a footage project, from the panel on the left. CUT then also suggests cuts that show the product while a person explains it.

## The result

You get a TikTok, a Reel and a Short, each from a different story. Each appears as soon as it is ready.

- **Openings.** Every cut has alternative openings that end on the same frame, so you can swap them without touching the rest. Compare them side by side, with the sound off if you like.
- **Direction** says what was done differently and why. **Post** holds the text to copy. **Checks** lists what is worth a look in the edit as it is now, and what CUT verified in the finished file. **Files** has the MP4, a version without music for in-app audio, subtitles, covers, the source log, a test plan and the editable `.cut` file. The `.cut` file can be passed on: it names your recordings without their folders, and leaves out your notes and what you asked to leave out.
- **Ideas.** Choose any idea for any platform, or make all nine.
- The chips under the button are CUT's guesses about topic, audience and so on. Change any of them, or ignore them.

CUT never posts for you.

## Editing

Open a cut in the editor. The timeline works like other editors; press `?` for every shortcut.

- **Say what to change**: write a request such as *Put the payoff first and leave the next ten seconds alone*. CUT shows the changes first. One undo takes them all back.
- **Transcript**: click a sentence to jump to it; select words to add or remove them from the cut.
- **Locks**: select a part and lock its trims, captions, music or framing. Nothing changes it until you unlock it, including CUT itself: not chat, not a card laid over it, not a page that is filmed again. That goes for the opening inside it too. You can still mute, solo or hide tracks to listen or look.
- **Versions**: CUT saves one before each big change. Compare any version with the current cut.

## Research

Research is off until you turn it on, for one project or for new ones too. The words CUT will send stand under **Trends** and beside **Make my cuts**, and nothing is sent before you press a button there. It never sends addresses, product names, transcripts or footage. The first check downloads about 250 MB of public news data; later ones need far less. Mark a project confidential to rule it out, or change what new projects do under **Setup**.

Results always carry their dates and say whether they are current, saved earlier, entered by you, or general storytelling advice. TikTok, Instagram and YouTube Studio have no open interface for their trend tools, so CUT tells you what to export or photograph and reads that.

No tool can promise views, and CUT does not.

## After you post

Under **After posting**, add the post and import its numbers from a CSV, by pasting, or by hand. Anything the platform did not report stays "not reported".

Add a retention graph and CUT lays it over the timeline. Click a drop to replay it, read two possible explanations, and make an alternate that changes one thing, with a prediction you can check. CUT will not draw a graph from an average.

## When something is missing

```bash
./cut doctor
```

It lists what is ready, what is missing and how to add it. CUT keeps working without the optional parts: without a narrator, cuts are led by captions; without a writer, CUT uses its own wording; without speech models, you can import subtitles.
