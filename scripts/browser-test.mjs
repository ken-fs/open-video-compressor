// Runs the demo page in real browser engines and compresses every sample.
// Usage: pnpm example && node scripts/browser-test.mjs <chrome|firefox|webkit> <samples dir>
// Needs `playwright` installed (npx playwright install firefox webkit). Chrome uses your
// installed Google Chrome: Playwright's own Chromium has no H.264 encoder.
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const { chromium, firefox, webkit } = await import("playwright");

const [which = "chrome", dir = "samples"] = process.argv.slice(2);
const root = new URL("../examples/basic/", import.meta.url).pathname;
const server = createServer((req, res) => {
  const path = req.url === "/" ? "index.html" : req.url.slice(1).split("?")[0];
  let body;
  try { body = readFileSync(join(root, path)); } catch { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": path.endsWith(".js") ? "text/javascript" : "text/html" }).end(body);
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

const browser = await { chrome: () => chromium.launch({ channel: "chrome" }), firefox: () => firefox.launch(), webkit: () => webkit.launch() }[which]();
const page = await browser.newPage();
await page.goto(url);
await page.waitForFunction(() => window.ovc);
console.log(which, JSON.stringify(await page.evaluate(() => window.ovc.support())));

const cases = [["target", 10], ["auto"], ["convert"]];
for (const f of readdirSync(dir).filter((n) => /\.(mp4|mov|mkv|webm)$/.test(n))) {
  await page.setInputFiles("#file", join(dir, f));
  for (const [mode, targetMB] of cases) {
    const r = await page.evaluate(async ([mode, targetMB]) => {
      const file = document.querySelector("#file").files[0];
      try {
        const r = await window.ovc.compress(file, { mode, targetMB });
        return { ok: true, in: file.size, out: r.bytes, hit: r.hitTarget, passes: r.attempts.map((a) => +a.seconds.toFixed(1)), audio: r.attempts[0].plan.audio.action, side: r.attempts.at(-1).plan.video.shortSide, notes: r.attempts[0].plan.notes };
      } catch (e) { return { ok: false, code: e.code, msg: String(e.message).slice(0, 160) }; }
    }, [mode, targetMB]);
    console.log([which, f, mode + (targetMB ? targetMB + "MB" : ""), r.ok ? `${(r.in / 1e6).toFixed(1)}→${(r.out / 1e6).toFixed(2)}MB hit=${r.hit} passes=${r.passes} audio=${r.audio} ${r.side}p ${r.notes.join(",")}` : `FAIL ${r.code} ${r.msg}`].join(" | "));
  }
}
await browser.close();
server.close();
