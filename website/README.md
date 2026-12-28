# Shifting website

The product landing page, user documentation, and design overview are
static HTML, CSS and a little JavaScript in `dist/`. They need no dependency
installation or build step, and load nothing from outside but the download's
address. The logo comes from the repository's `assets/logo.svg`. Icons are the
app's own, [Lucide](https://lucide.dev) (ISC); the paper's one is from
[Phosphor](https://phosphoricons.com) (MIT). No analytics, account system, or
application data is embedded.

The landing page's download buttons resolve the latest stable GitHub release's
Apple silicon DMG through the public GitHub API. They fall back to the latest
release page if the request fails or no matching installer is available. Whoever
comes with a phone gets the iPhone app instead. Verify the resolver with
`node --test scripts/website-download.test.mjs` from the repository root.

The landing page has one idea, from the logo: three lines, and the one in the
middle is lit. Agents write more lines than anyone can read, and Shifting lights
the one that needs you. So yellow (`--lit`) stands for that alone, in every
section, and for the download, which is what the page asks for. The page opens
and ends as the logo's tile. The lines that rise behind the first window are
drawn by `home.js`: one column for each agent, and an agent that waits for an
answer stops writing, with its last line lit, for as long as its card is open.

It explains by drawings that move, one claim each, with a sentence or two. They
are plain HTML in the app's own look and words, and show only what the app can
do: when one of its screens changes, so does its drawing. The sample data is
invented. `play.js` plays them, the same as for the service's overview; it and
the fonts are links into `cloud/`, which the deployment follows. How a film's
steps are marked is told below. Put feature details in the guides, not on the
landing page.

Keep the visual system closed. What all pages share stands at the top of
`style.css`: the logo's violet, its yellow, and tints of the violet for
surfaces, each with a light and a dark side (`light-dark()`). The reading pages
follow the visitor's system; the landing page is always light, and its own
layout is in `home.css`. Motion uses the shared `--ease` curve. Under reduced
motion nothing travels, and each drawing shows its most telling step
(`data-still`). Labels use sentence case.

The service's pages, in [`cloud/`](cloud/), are a site of their own: the overview,
the docs that say what's different from Shifting and what the service promises,
and what it keeps about people. The service's server has them at the root of its
address, and this site doesn't publish them: its `cloud.html` only leads
there. Shifting's pages describe Shifting alone; whatever is true
only of the service belongs in `cloud/`. The folder brings its own styles, fonts
and pictures and loads nothing from outside, and its links to Shifting's pages
are whole addresses. A part people can't use yet says "Work in progress", and a
promise names what it covers: what runs on our computers, we can read.

People register and sign in on the server's own pages, `/register` and
`/sign-in`. It draws them with `cloud.css` and the mark `cloud.svg`, so that
file has what all pages share and theirs, and nothing else; `site.css` has what
the overview and the docs share, and `home.css` the overview's own layout. The
service's color is the bright line in Shifting's logo. These pages stand under a
sky, light or dark as the visitor's system is: every color with two sides is a
`light-dark()` at the top of `cloud.css`. A server without a website draws its
pages in Shifting's colors, with Shifting's logo.

The overview is the end of one working day and always starts light. It opens on
a bright afternoon, whose sun goes down as the first drawing plays, and ends at
night over the same hills. Color comes from that sky alone: the page around it
stays white, and yellow is for the sun and for what someone presses in a drawing.

It explains by drawings that move, one claim each, and the first shows a Mac and
an iPhone in the same chat. They are plain HTML in the app's own look and words,
and show only what the app can do: when one of its screens changes, so does its
drawing. `play.js` plays them. `data-steps` on a drawing says how many seconds
each step stays, and `data-in` and `data-out` on a part from which step on it is
there and until which. The chapters under a drawing show its parts one by one,
and someone who asked for less motion gets stills, the first of them the step in
`data-still`. The places at a window's side are one `<template>`. A drawn window
goes by its own width, so check it narrow and wide, with the pointer, by
keyboard alone, and under reduced motion.

## Publish with GitHub Pages

The public address is [shiftingcode.com](https://shiftingcode.com/).
Enable it once in the repository's **Settings → Pages → Build and deployment**
by selecting **GitHub Actions** as the source. The domain stands
there too, under **Custom domain**; the old `github.io` address leads to it.

The [Deploy website workflow](../.github/workflows/website.yml) publishes
`website/dist/` when that directory or the workflow changes on `main`. It can
also run manually from **Actions → Deploy website → Run workflow**. Wait for
the deployment to succeed before opening the site. No app build is needed.

## Preview and edit

From the repository root, preview with:

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory website/dist
```

Open `http://127.0.0.1:4173/`. The service's pages preview the same way from
`website/cloud`. Check the landing page, Docs index, eight topic
guides, design page, the design paper and its Save as PDF print layout, and `404.html`; also check navigation,
topic links, both color schemes, the stills under reduced motion, and
narrow layouts after edits. GitHub Pages serves `404.html` for missing pages;
its relative links resolve for missing top-level pages only. The user guide lives in [`documentation.md`](documentation.md) and
is presented in the Docs index (`dist/documentation.html`) and eight focused
`dist/guide-*.html` pages. Keep their instructions consistent with the Markdown
guide and current app controls. Keep the repository README headline and summary
aligned with the landing page. Prefer a short introduction and three or four
steps per task; leave implementation contracts in source. The Docs index keeps
old topic links working through `doc-links.js`; use direct guide links elsewhere
on the website. The two public design documents are
[`docs/design.md`](../docs/design.md) and
[`docs/architecture.md`](../docs/architecture.md). Keep their durable product
intent and architecture separate from user-facing feature descriptions. Do not
publish internal specifications, implementation notes, or unverified release
claims.

The `dist/assets/app-*` images show the app's actual React components in its
dark palette, captured at 2× scale. The Assistant guide shows the open bar and
dictation; the Agents guide shows what a started task knows, the pull request it
ends in, and the two ways to add a rule; the iPhone guide shows the iPhone app.
The repository README shows Home, that pull request and the iPhone app. Take
them again when these screens change: the tests below fail where a picture would
show something that couldn't be loaded.

`app-assistant.jpg` comes from the Assistant browser test's screenshot mode,
cropped from the dark capture: from `frontend/`, run
`src/assistant/assistantBrowser.test.ts` with
`SHIFTING_ASSISTANT_SCREENSHOTS=<folder>` through `npx vitest run`. It is the
open bar in `assistant-dark.png`, with 40 pixels of the page around it.
Leave out views whose sample text names a real repository.

`app-dictation.gif` and its reduced-motion still `app-dictation.jpg` come from
the `start` story of `src/assistant/dictationMovieBrowser.test.ts`: from
`frontend/`, run it with `SHIFTING_DICTATION_FRAMES=<folder>` through
`npx vitest run`. It writes each dark 2× frame as a PNG, plus `holds.json` with
each frame's hold in milliseconds. Encode the frames in order at 1100 × 700,
halving each frame, with one 256-color palette per frame, no dithering, and
unused colors dropped, for example with Pillow's `reduce(2)`, fast octree
quantizer, and `optimize`; one shared palette turns the window buttons and
running spinner gray. The story talks hands-free with no pointer, as the
default dictation setting does: once the words stop, the strip counts down in
real seconds and the words send themselves. The still is `frame-08.png`, where
the strip shows the words as heard and the countdown starting.

`app-home.webp` shows Home's decisions one after the other. It comes from
`src/home/homeMovieBrowser.test.ts`: from `frontend/`, run it with
`SHIFTING_HOME_MOVIE_FRAMES=<folder>` through `npx vitest run`. Decide shows a
pull request's description, goes down to the drafted reply and sends it,
answers an agent's question, and merges the user's approved pull request, one
card at a time and each after its five seconds with Undo; Today then offers the
next pick, and Start marks it as started. Encode the frames in order as an
animated WebP at their full 2200 × 1400 size, with each frame's hold and
quality 70, for example Pillow's `save_all` with `duration` and `method=6`.

`app-start-task.webp` shows what a started task's agent knows, and
`app-start-result.webp` the pull request it ends in, both from one made-up story
in `example/harbor`. They come from `src/startPlacesBrowser.test.ts`: from
`frontend/`, run it with `SHIFTING_START_PLACES_PICTURES=<folder>` through
`npx vitest run`. It writes one dark 2× PNG for each place a task starts from,
and these two last, as `task` and `result`. Encode them at their full
2080 × 1360 size as still WebPs with quality 80 and `method=6`.

`app-rules.webp` and its reduced-motion still `app-rules.jpg` show Settings →
Rules and Add a rule over it. They come from `src/rules/rulesMovieBrowser.test.ts`:
from `frontend/`, run it with `SHIFTING_RULES_MOVIE_FRAMES=<folder>` through
`npx vitest run`. The page lists Shifting's built-in pull request rules and one
is switched off; then two suggestions and a rule typed with Enter each become
their own item, one is taken out, and one save lists the new rules after the
built-in ones. Encode the frames like the Home loop, at their full 2200 × 1920
size. The still is `frame-07.png`, with three items listed.

`app-rules-assistant.jpg` comes from the Assistant browser test's screenshot
mode, like `app-assistant.jpg`: the open bar in `assistant-rules-dark.png`,
with 40 pixels of the page around it. The conversation asks what makes a pull
request good, and the card offers three rules as items.

`app-iphone.webp` and its still `app-iphone.jpg` show the iPhone app on its
sample data, as the App Store screenshots in `apple/AppStore/` do. Build the
Debug app for an iPhone 17 Pro simulator with `CODE_SIGNING_ALLOWED=NO
SHIFTING_CLOUDKIT_ENABLED=NO`, set the status bar to 9:41 and the appearance to
dark, and launch it with `--ui-sample`. Take `xcrun simctl io <id> screenshot`
on Decide, after Allow once with its Undo, on the next card, and on Today; the
last four frames are launches with `--ui-screen work`, `pr-142`, `pr-checks`
and `chat`. Encode the eight frames at half size, 603 × 1311, as an animated
WebP like the Home loop, holding them 2.2, 1.3, 1.8, 2.2, 1.5, 1.8, 1.8 and
2.6 seconds. The still is the first frame.

Capture through an isolated browser fixture with sample bridge data, blocked
external images and connections, and no live provider or backend. The Assistant
uses `AssistantPanel` with anonymous conversation, receipt, and waiting-card
fixtures; Home uses `HomePage` beside `AppSidebar` with queue, question, and
pick fixtures. Both use the fictional `example/harbor` repository with generic
contributor labels. These are illustrative sample outcomes, not live provider
results. Never capture
credentials or private active work. Use generic contributor labels, not real
personal names or usernames. Keep screenshot provenance here; omit capture
metadata and technical captions from the landing page.

`.openai/hosting.json` identifies the existing Sites project and declares the
static directory. Reuse that project for updates. Source synchronization and
deployment should use an isolated Site checkout, not initialize a nested Git
repository here or push the desktop app's source to the hosting repository. The
Site starts private; changing the audience is a separate explicit decision.

Any static host can serve `dist/` as-is. Internal links are relative so the site
can also be served beneath a project path.
