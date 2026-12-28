/* Licensed under the Apache License, Version 2.0. See the repository LICENSE. */
/*
 * Takes the picture at the top of the repository's README: the landing page's first drawing, still, at the moment an agent's question waits on the Mac
 * and the iPhone. Once for a white page and once for a black one, with nothing behind it. From frontend/:  npx electron ../website/readme-picture.cjs
 * It writes assets/shifting.png and assets/shifting-dark.png.
 */
const { app, BrowserWindow, session } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const WIDTH = 920;
const SHARP = 2;

// Only the drawing stays, with its sentence and the agents' lines, laid out for GitHub's width.
const LAYOUT = `
  html, body { background: transparent !important; overflow: hidden !important; }
  main > :not(.hero), body > :not(main, template, svg), .hero :is(.head, .lead, .row), .both .chapters { display: none !important; }
  .hero { margin: 0 !important; padding: 2px 0 44px !important; border-radius: 0 !important; background: none !important; }
  .hero .wrap { width: auto !important; max-width: none !important; margin: 0 !important; padding: 0 12px !important; }
  .opening { padding: 6px 0 64px !important; }
  .opening h1 { font-size: 44px !important; line-height: 46px !important; }
  .both { --high: 480px !important; }
  .wall { right: 34px !important; height: 164px !important; }
  .tally { display: grid !important; right: 482px !important; }`;

// The app's own colors for either theme are in frontend/src/css/tokens.css.
const THEMES = {
  shifting: {
    lines: "24 24 27",
    css: `
  .opening h1, .tally b { color: oklch(0.141 0.005 285.8) !important; }
  .tally em { color: oklch(0.5 0.12 60) !important; }
  .both .window { box-shadow: 0 0 0 1px rgb(0 0 0 / 12%), 0 24px 48px -28px rgb(0 0 0 / 40%) !important; }
  .both .iphone { box-shadow: 0 0 0 1.5px #4b4556, 0 24px 44px -22px rgb(0 0 0 / 55%) !important; }`,
  },
  "shifting-dark": {
    lines: "255 255 255",
    css: `
  .hero { padding-bottom: 16px !important; }
  .opening h1, .tally b { color: oklch(0.985 0 0) !important; }
  .both .app { --on: oklch(0.985 0 0); --quiet: oklch(0.72 0.015 286); --page: oklch(0.141 0.005 285.8); --side: oklch(0.166 0.005 286); --fill: oklch(0.274 0.006 286);
    --edge: oklch(1 0 0 / 12%); --picked: oklch(1 0 0 / 13%); --yes: oklch(0.78 0.14 145); --ai: oklch(0.8 0.15 155); --waits: oklch(0.83 0.14 80); }
  .both .window { box-shadow: 0 0 0 1px oklch(1 0 0 / 16%) !important; }
  .both .iphone { --page: #000; box-shadow: 0 0 0 1.5px #5b5865 !important; }
  .both .card { background: oklch(0.21 0.006 285.9); }
  .both :is(.act, .go) { background: oklch(0.92 0.004 286.3) !important; color: oklch(0.21 0.006 285.9) !important; }
  .both .do :is(i:not(.ring), a) { color: oklch(0.79 0.01 286); }
  .both .repo { color: oklch(0.21 0.006 285.9); }
  .both .side .work i { border-color: var(--side); }
  .both .spin { border-color: oklch(1 0 0 / 18%); border-top-color: var(--quiet); }`,
  },
};

app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "readme-picture-")));
app.dock?.hide();
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (_, answer) => answer({ cancel: true }));
  for (const [name, { lines, css }] of Object.entries(THEMES)) {
    const window = new BrowserWindow({
      show: false,
      width: WIDTH * SHARP,
      height: 800 * SHARP,
      useContentSize: true,
      transparent: true,
      frame: false,
      webPreferences: { offscreen: true, backgroundThrottling: false },
    });
    const page = window.webContents;
    await page.loadURL("about:blank");
    page.debugger.attach("1.3");
    // With less motion the drawing is a still already. Its lines are the same each time, in the theme's ink.
    await page.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await page.debugger.sendCommand("Page.enable");
    await page.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", {
      source: `{
        let seed = 7;
        Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        const ink = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, "fillStyle");
        Object.defineProperty(CanvasRenderingContext2D.prototype, "fillStyle", { ...ink, set(color) { ink.set.call(this, String(color).replace("255 255 255", "${lines}")); } });
      }`,
    });
    await page.loadFile(path.join(__dirname, "dist/index.html"));
    page.setZoomFactor(SHARP);
    await page.insertCSS(LAYOUT + css);
    const height = await page.executeJavaScript(`(async () => {
      // The lines' canvas takes a new size only when its width changes.
      document.querySelector(".wall").width = 1;
      await document.fonts.ready;
      await new Promise((done) => setTimeout(done, 700));
      return Math.round(document.querySelector(".hero").getBoundingClientRect().height);
    })()`);
    const picture = await page.capturePage({ x: 0, y: 0, width: WIDTH * SHARP, height: height * SHARP });
    fs.writeFileSync(path.join(__dirname, "../assets", `${name}.png`), picture.toPNG());
    console.log(`${name}.png ${WIDTH * SHARP} × ${height * SHARP}`);
    window.destroy();
  }
  app.exit(0);
});
