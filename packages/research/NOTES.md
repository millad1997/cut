# Research: what was checked, and how

Checked on 26 December 2026 from the build container.

How to read the "Checked by" column:

- **live**: CUT fetched the source itself and the result is in `.cut-test/research/`.
- **search summary**: a web search tool returned a summary of the page. The page itself was not opened, because this container's network does not allow later.com, xyla.ai, lightreel.ai and most other sites. Treat these as second-hand.
- **not confirmed**: looked for and not found.

## Sources CUT can read by itself

| Source | State here |
|---|---|
| GDELT 2 GKG files over `storage.googleapis.com/data.gdeltproject.org/gdeltv2/` | live, end to end |
| Wikipedia search and Wikimedia pageviews | written against the documented format, tested with a local server, **not verified live here** |
| Hacker News (Algolia) | same, **not verified live here** |
| Google News RSS | same, **not verified live here**. CUT asks the site's robots.txt first, so this source may turn out to be unavailable |
| YouTube Data API v3 | same, **not verified live here**, needs the user's own key |
| Later, Lightreel and Xyla report pages | the reader is tested on hand-made pages only. The real page layouts were **not** seen, so check on the Mac that items and dates come out right |

To check the rest on the Mac: `node packages/research/test/live-run.ts website all`.

### GDELT, measured here

- 56 files (00:00, 06:00, 12:00 and 18:00 UTC on 14 days) hold about 47,000 English articles and are about 200 MB to download. The 16 extra files for the 30-day line add about 50 MB. A first run took 16 to 25 seconds; later runs download only new files (four a day for the two weeks, about 15 MB). Kept data is about 5 MB.
- Narrow topics are rare in general news. "group travel" and "home audio repair" matched 0 to 2 stories in two weeks. CUT reports that as too few to call, and measures the wider subject separately.
- In the 26 December run, travel headlines were up 49% week on week. Christmas travel is the likely reason, so the result carries that caveat.
- GDELT also publishes an Article List (`gdeltv3/gal/YYYYMMDDHHMMSS.gal.json.gz`) on the same host. It gave 41,000 English articles in 40 MB, about five times more per megabyte, but file sizes vary a lot from one sample to the next (97 to 1,627 English articles). It is a possible replacement if download size matters.

## The dated examples from the brief

| Claim in the brief | Result | Checked by |
|---|---|---|
| Xyla: 34% of tracked openings were built on familiar situations | Consistent. Xyla's hooks index says "relatable callout" is the most common opening at 34%, from 1,189 trending product videos over 30 days, and says this is how often a style appears, not how well it performs. Another Xyla page gives 35%. The date 21 December and the linked page itself were not confirmed. https://www.xyla.ai/hooks/ | search summary |
| Lightreel: a grocery challenge under constraints, from one creator's series | The December 2026 Instagram report exists. The grocery challenge was **not confirmed**: two searches did not surface it. https://lightreel.ai/blogs/whats-trending-on-instagram | not confirmed |
| Later, Reels, 25 December: tight crop, then a wider reveal | Consistent. The entry is "Not right now honey", dated 25 December 2026. https://later.com/blog/instagram-reels-trends/ | search summary |
| Later, TikTok, 25 December: past to present, and four seasons | Consistent. "Losing our baby faces together" and "one girl, four seasons", both dated 25 December 2026. https://later.com/blog/tiktok-trends/ | search summary |

All of them stay "reported" and "cached" in the app. None says how many creators took part, and none shows growth.

## The studies behind the evergreen tests

| Study | What was confirmed | Checked by |
|---|---|---|
| Baek and others, Nature Communications, 1 July 2025, PMC12215788 | Three studies. People were more willing to share what they expected their own circle to see alike; study 3 tested cause | search summary |
| Aubin Le Quéré and Matias, Scientific Reports, "When curiosity gaps backfire" | 8,977 headline experiments. More specific wording helped vague headlines and hurt very specific ones. Full text: https://pmc.ncbi.nlm.nih.gov/articles/PMC11704130/. That PubMed 39762307 is this paper was not confirmed separately | search summary |
| Berger and Milkman, Journal of Marketing Research, 10.1509/JMR.10.0353 | About 7,000 New York Times articles. High-arousal emotions went with more emailing. The claim about practical value was not confirmed, so the app does not repeat it | search summary |
| Tellis and others, Journal of Marketing, via the AMA page | YouTube ads from about 100 large brands. Prominent branding went with less sharing, strong emotion with more | search summary |
| Wals and others, Journal of the Academy of Marketing Science, s11747-025-01137-x | 2,520 viewings of 42 public service videos. Short, simple scenes brought viewers' attention together. No universal cut length | search summary |

## Frame margins and length, for `packages/core/src/platform.ts`

This package does not own that file. These are findings for whoever does. All are from search summaries.

| Platform | Length | Margins |
|---|---|---|
| TikTok | Up to 10 minutes recorded in the app, up to 60 minutes uploaded (https://support.tiktok.com/en/using-tiktok/creating-videos/camera-tools). `maxSec: 600` is the recording limit, not the upload limit | TikTok's help pages give **no numbers**. They say the safe zone depends on format, caption length and add-ons, and offer files to download (https://ads.tiktok.com/help/article/tiktok-auction-in-feed-ads). Third-party figures for 1080×1920 disagree: top 160 to 240, bottom 480 to 660, sides 65 to 151 |
| Reels | Over 3 minutes is allowed but not recommended to new audiences (Instagram's Help Center and https://creators.instagram.com/blog/the-latest-with-instagram). Boosted Reels: 90 seconds | Meta's ad guide suggests leaving about 14% at the top, 35% at the bottom and 6% at each side, which is 269, 672 and 65 px at 1080×1920 (https://www.facebook.com/business/ads-guide/update/image/instagram-reels, an image-ad page). Meta's developer page repeats the 35%. The current profile uses 220 and 420, so it is less strict than Meta's ad advice |
| Shorts | Up to 3 minutes for uploads since the date YouTube gives on its help page (https://support.google.com/youtube/answer/15424877). As ads, only the first 60 seconds play in the Shorts feed | Google's Shorts ads page says to avoid the top 10%, bottom 25% and right 10%, which is 192, 480 and 108 px (https://business.google.com/us/ad-solutions/youtube-ads/shorts-ads/). A third-party tool reads 288, 672, 48 and 192 px from Google's own diagram; that was not confirmed |

These are ad guidelines. Organic posts usually have fewer elements on top of them. None of this was measured on a phone.

## Tools without an open interface

- TikTok Creator Search Insights: search for it in the app and tap View; "Content gap" lists topics with many searches and few videos (https://support.tiktok.com/en/using-tiktok/growing-your-audience/creator-search-insights). Search summary.
- TikTok Creative Center: whether it can export a CSV was **not confirmed**, so the instructions ask for screenshots.
- YouTube Studio: the Trends tab is being replaced by Research, and Analytics is being renamed Insights (https://support.google.com/youtube/answer/17232321). It may look different per account. Search summary.
- Instagram: whether Reels insights can be exported as a CSV was **not confirmed**, so the instructions ask for screenshots or typed figures.

## Limits worth knowing

- Only English topic words can be sent. A topic in another language, or a specialist word missing from `src/vocab.ts`, falls back to a fixed subject label or to no request at all. Adding ordinary words to that list is safe; adding names is not.
- A private project described entirely in ordinary words, such as "wireless earbuds for dogs", still sends those ordinary words. Mark such a project confidential.
- YouTube never reports growth here, because older posts have had longer to collect views.
