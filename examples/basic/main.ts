// Smallest possible demo: pick a file, compress to a target size, download.
// Run: pnpm example, then serve this folder (e.g. `npx serve examples/basic`).
import { compress, support, CompressError } from "../../src/index.js";

const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;
const fileInput = $<HTMLInputElement>("#file");
const targetInput = $<HTMLInputElement>("#target");
const status = $<HTMLParagraphElement>("#status");
const link = $<HTMLAnchorElement>("#download");

support().then((s) => {
  if (!s.mp4) status.textContent = "This browser can't encode MP4 video. Try the latest Chrome, Edge or Safari.";
});

$<HTMLButtonElement>("#go").addEventListener("click", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  link.hidden = true;
  const targetMB = Number(targetInput.value) || 10;
  try {
    const r = await compress(file, { mode: "target", targetMB }, {
      onProgress: (f) => (status.textContent = `Compressing… ${Math.round(f * 100)}%`),
    });
    status.textContent = `${(file.size / 1e6).toFixed(1)} MB → ${(r.bytes / 1e6).toFixed(1)} MB in ${r.attempts.length} pass(es)`;
    link.href = URL.createObjectURL(r.blob);
    link.download = file.name.replace(/\.[^.]+$/, "") + "-compressed.mp4";
    link.hidden = false;
  } catch (e) {
    status.textContent = e instanceof CompressError ? `${e.code}: ${e.message}` : String(e);
  }
});

// Used by scripts/browser-test.mjs
(window as unknown as Record<string, unknown>).ovc = { compress, support };
