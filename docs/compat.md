# Compatibility test — 2026-12-05

Machine: Apple Silicon Mac (macOS 26). Browsers driven by Playwright 1.5x: Google Chrome (stable, `channel: "chrome"`), Playwright Firefox and Playwright WebKit (close to Safari). Clips come from `scripts/make-samples.sh`: synthetic test patterns with noise added, which is the hardest case for rate control. Real phone footage usually compresses more easily.

Times are the encode time per pass in seconds.

## Target 10 MB

| Clip | Chrome | WebKit | Firefox |
|---|---|---|---|
| HEVC 4K 30 fps, 10 s, 53 MB (.mov) | 8.31 MB, 1 pass, 1.4 s | 9.31 MB, 1 pass | ❌ `cannot-decode-video` |
| H.264 1080p 60 fps, 30 s, 78 MB | 9.27 MB, 1 pass, 3.5 s (dropped to 30 fps) | 9.26 MB, 1 pass | 9.27 MB, 1 pass |
| H.264 1080p 30 fps, 30 s, 48 MB (.mkv) | 9.28 MB, 1 pass, 3.5 s | 9.28 MB | 9.30 MB |
| VP9 720p, 20 s, 11 MB (.webm) | 9.21 MB, 1.2 s | 9.07 MB | 9.36 MB |
| H.264 portrait 1080×1920, 15 s, 21 MB | 9.32 MB, 1.8 s | 9.32 MB | 9.25 MB |
| H.264 1080p 30 fps, 150 s, 755 MB, target 25 MB | 23.76 MB at 720p, 11.2 s | — | — |

## Things we learned

- `new Quality(number)` means a 0–1 quality level, not a bitrate. Use `new Quality({ bitrate })`.
- Hardware H.264 encoders overshoot on noisy, high-frame-rate footage: the first versions of the planner came out ~90% over the target at 1080p60. Dropping to 30 fps when the budget is tight fixed it in one pass.
- Chrome's encoder overshot auto mode on 1080p60 by ~2× (WebKit didn't). Auto / quality mode now retries once when the output is > 1.4× the estimate.
- Firefox has no AAC encoder. Without handling it, Mediabunny silently drops the audio track. We copy the source audio when the container allows it, otherwise encode Opus into MP4.
- Playwright's bundled Chromium has no H.264 encoder (proprietary codec). Use your installed Chrome for tests.
- No SharedArrayBuffer is needed, so no COOP/COEP headers (which would break ad and analytics iframes on a website).
