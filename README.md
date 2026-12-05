# open-video-compressor

Compress videos right in the browser. Your file never leaves your device: no upload, no server, no queue.

This is the engine behind **[openvideocompressor.com](https://openvideocompressor.com)**, a free online video compressor. It's open source so you can check for yourself that nothing gets sent anywhere, or use it in your own app.

It's built on [Mediabunny](https://mediabunny.dev) and the browser's built-in [WebCodecs](https://developer.mozilla.org/docs/Web/API/WebCodecs_API) encoders, so most machines get hardware encoding. In our tests a 30-second 1080p clip takes about 2–7 seconds on an M-series Mac.

## What it does

- **Hit a file size.** Ask for 10 MB (Discord's free limit) or 25 MB (Gmail) and you get a file under it. If the first pass comes out too big, it re-encodes with a lower bitrate, up to 3 tries.
- **Auto mode.** Sensible settings for a smaller file that still looks good: 1080p max, bitrate picked from resolution and frame rate.
- **Quality slider.** 0 = smallest file, 1 = best quality.
- **Convert.** MOV → MP4, MKV → MP4, MP4 → WebM. If the video doesn't need re-encoding, the packets are copied as-is, which takes well under a second.
- **Reads** MP4, MOV, MKV, WebM, MPEG-TS. **Writes** MP4 (H.264 + AAC/Opus) or WebM (VP9 + Opus).
- Steps down resolution (1080p → 720p → 480p → 360p) and drops 60 fps to 30 fps when the size target is tight, and tells you when a target is impossible.

## Use it

```bash
pnpm add github:ken-fs/open-video-compressor#v0.1.0
```

```ts
import { compress, support, CompressError } from "@openvideocompressor/core";

const s = await support();
if (!s.mp4) console.log("This browser can't encode MP4");

try {
  const result = await compress(file, { mode: "target", targetMB: 10 }, {
    onProgress: (f) => console.log(`${Math.round(f * 100)}%`),
  });
  const url = URL.createObjectURL(result.blob); // result.bytes <= 10,000,000
} catch (e) {
  if (e instanceof CompressError) console.log(e.code); // "cannot-decode-video", "target-too-small", …
}
```

It also works inside a Web Worker (recommended for UIs: the page stays responsive).

Options:

| Option | Values |
|---|---|
| `mode` | `"auto"`, `"target"`, `"quality"`, `"convert"` |
| `targetMB` | number (1 MB = 1,000,000 bytes, so results fit under MiB-based limits too) |
| `quality` | 0–1 (mode `"quality"`) |
| `maxShortSide` | e.g. `1080`, `720` (defaults to 1080 in auto / target mode) |
| `maxFps` | e.g. `30` |
| `format` | `"mp4"` (default) or `"webm"` |
| `mute` | `true` to remove audio |

The planning logic (`plan()`, `nextAttempt()`, `fileSizeFor()`, `maxDurationFor()`) is pure and has no browser dependencies, so you can use it to show size estimates before encoding.

## Check that nothing is uploaded

1. Open the [demo](examples/basic) or [openvideocompressor.com](https://openvideocompressor.com).
2. Open DevTools → **Network**, then compress a video. You'll see no request carrying your file.
3. Or load the page, turn off Wi-Fi, and compress. It still works.

## Browser support

Tested on 2026-12-05 with synthetic clips (see `scripts/make-samples.sh`). Details in [docs/compat.md](docs/compat.md).

| | Chrome / Edge | Safari | Firefox |
|---|---|---|---|
| H.264 MP4 / MKV in | ✅ | ✅ | ✅ |
| HEVC (iPhone) in | ✅ | ✅ | ❌ can't decode HEVC, you get a clear error |
| VP9 WebM in | ✅ | ✅ | ✅ |
| AAC audio out | ✅ | ✅ | No AAC encoder: original audio is copied, or re-encoded to Opus |

## Develop

```bash
pnpm install
pnpm test          # planning logic unit tests
pnpm example       # builds examples/basic/bundle.js; serve the folder to try it
bash scripts/make-samples.sh /tmp/samples                 # needs ffmpeg
node scripts/browser-test.mjs chrome /tmp/samples         # needs playwright; also firefox / webkit
```

## License

MIT. Mediabunny is MPL-2.0. You can use it in MIT or closed-source projects; only changes to Mediabunny's own files have to be shared.
