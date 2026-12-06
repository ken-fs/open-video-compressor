// Browser side: reads the file, asks plan.ts what to do, and runs the encode with Mediabunny + WebCodecs.
// Works on the main thread or inside a Web Worker. The file never leaves the device.
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
  type ConversionAudioOptions,
  type ConversionVideoOptions,
} from "mediabunny";
import {
  MB,
  nextAttempt,
  outputSize,
  plan,
  type Capabilities,
  type CompressOptions,
  type EncodePlan,
  type MediaInfo,
} from "./plan.js";

export type ErrorCode =
  | "no-webcodecs"
  | "unsupported-input"
  | "no-video"
  | "cannot-decode-video"
  | "no-video-encoder"
  | "target-too-small"
  | "out-of-memory"
  | "canceled"
  | "unknown";

export class CompressError extends Error {
  constructor(public code: ErrorCode, message?: string) {
    super(message ?? code);
    this.name = "CompressError";
  }
}

export interface Attempt {
  plan: EncodePlan;
  bytes: number;
  seconds: number;
}

export interface CompressResult {
  blob: Blob;
  bytes: number;
  info: MediaInfo;
  attempts: Attempt[];
  /** false only in target mode, when we gave up above the target. */
  hitTarget: boolean;
}

export interface RunOptions {
  /** 0–1 across all attempts. */
  onProgress?: (fraction: number, attempt: number) => void;
  /** Called once the plan is known, before encoding starts. */
  onPlan?: (plan: EncodePlan, info: MediaInfo) => void;
  signal?: AbortSignal;
  /** Override capability detection (tests, or to force a code path). */
  capabilities?: Capabilities;
}

/** Auto / quality mode: retry once when the output is this many times bigger than the estimate. */
const OVERSHOOT_TOLERANCE = 1.4;

let capsCache: Promise<Capabilities> | null = null;

/** Which encoders this browser has. Cached after the first call. */
export function capabilities(): Promise<Capabilities> {
  if (!capsCache) {
    const safe = (p: Promise<boolean>) => p.catch(() => false);
    capsCache = (async () => {
      if (typeof VideoEncoder === "undefined") return { encode: { avc: false, vp9: false, aac: false, opus: false } };
      const [avc, vp9, aac, opus] = await Promise.all([
        safe(canEncodeVideo("avc")),
        safe(canEncodeVideo("vp9")),
        safe(canEncodeAudio("aac")),
        safe(canEncodeAudio("opus")),
      ]);
      return { encode: { avc, vp9, aac, opus } };
    })();
  }
  return capsCache;
}

export interface SupportReport extends Capabilities {
  webcodecs: boolean;
  /** Can this browser compress to MP4 at all? */
  mp4: boolean;
  webm: boolean;
}

export async function support(): Promise<SupportReport> {
  const caps = await capabilities();
  const webcodecs = typeof VideoEncoder !== "undefined" && typeof VideoDecoder !== "undefined";
  return { ...caps, webcodecs, mp4: webcodecs && caps.encode.avc, webm: webcodecs && caps.encode.vp9 };
}

function openInput(file: Blob) {
  return new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
}

/** Read duration, size, codecs, frame rate and bitrate. Fast: only reads headers and a sample of packets. */
export async function probe(file: Blob): Promise<MediaInfo> {
  const input = openInput(file);
  try {
    let container: string;
    try {
      container = (await input.getFormat()).name;
    } catch {
      throw new CompressError("unsupported-input", "This file type can't be read in the browser.");
    }
    const [durationSec, v, a] = await Promise.all([
      input.computeDuration(),
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
    const info: MediaInfo = { sizeBytes: file.size, durationSec, container, video: null, audio: null };
    if (v) {
      const stats = await v.computePacketStats(300).catch(() => null);
      info.video = {
        codec: v.codec,
        width: v.displayWidth,
        height: v.displayHeight,
        fps: stats && Number.isFinite(stats.averagePacketRate) ? Math.round(stats.averagePacketRate * 100) / 100 : null,
        bitrate: stats && Number.isFinite(stats.averageBitrate) ? Math.round(stats.averageBitrate) : null,
        canDecode: await v.canDecode().catch(() => false),
      };
    }
    if (a) {
      const stats = await a.computePacketStats(300).catch(() => null);
      info.audio = {
        codec: a.codec,
        channels: a.numberOfChannels,
        sampleRate: a.sampleRate,
        bitrate: stats && Number.isFinite(stats.averageBitrate) ? Math.round(stats.averageBitrate) : null,
        canDecode: await a.canDecode().catch(() => false),
      };
    }
    return info;
  } finally {
    input.dispose?.();
  }
}

function videoOptions(info: MediaInfo, p: EncodePlan): ConversionVideoOptions {
  if (p.video.copy) return {};
  const opts: ConversionVideoOptions = {
    codec: p.video.codec,
    quality: new Quality({ bitrate: p.video.bitrate, bitrateMode: "variable" }),
    forceTranscode: true,
  };
  const srcShort = Math.min(info.video!.width, info.video!.height);
  if (p.video.shortSide < srcShort) Object.assign(opts, outputSize(info, p.video.shortSide), { fit: "contain" as const });
  if (p.video.fps) opts.frameRate = p.video.fps;
  return opts;
}

function audioOptions(p: EncodePlan): ConversionAudioOptions {
  if (p.audio.action === "drop") return { discard: true };
  if (p.audio.action === "copy") return {};
  return { codec: p.audio.codec, quality: new Quality({ bitrate: p.audio.bitrate }), forceTranscode: true };
}

async function runOnce(
  file: Blob,
  info: MediaInfo,
  p: EncodePlan,
  onProgress: ((f: number) => void) | undefined,
  signal: AbortSignal | undefined,
): Promise<Blob> {
  const input = openInput(file);
  const target = new BufferTarget();
  const output = new Output({
    format: p.format === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });
  const conversion = await Conversion.init({
    input,
    output,
    tracks: "primary",
    showWarnings: false,
    video: videoOptions(info, p),
    audio: audioOptions(p),
  });
  if (!conversion.isValid || !conversion.utilizedTracks.some((t) => t.isVideoTrack())) {
    const reasons = conversion.discardedTracks.map((d) => `${d.track.type}:${d.reason}`).join(", ");
    input.dispose?.();
    throw new CompressError(
      reasons.includes("video:undecodable") ? "cannot-decode-video" : "no-video-encoder",
      `Can't convert this video here (${reasons || "invalid"}).`,
    );
  }
  if (onProgress) conversion.onProgress = (f) => onProgress(f);
  const abort = () => void conversion.cancel();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    await conversion.execute();
  } catch (e) {
    if (e instanceof ConversionCanceledError || signal?.aborted) throw new CompressError("canceled");
    if (e instanceof RangeError) throw new CompressError("out-of-memory", "Ran out of memory. Try a lower resolution.");
    throw e;
  } finally {
    signal?.removeEventListener("abort", abort);
    input.dispose?.();
  }
  const buf = target.buffer;
  if (!buf) throw new CompressError("unknown", "Encoder produced no output.");
  return new Blob([buf], { type: p.format === "webm" ? "video/webm" : "video/mp4" });
}

/**
 * Compress one file. In "target" mode it re-encodes (up to `maxAttempts` times) until the result fits.
 */
export async function compress(file: Blob, opts: CompressOptions, run: RunOptions = {}, maxAttempts = 3): Promise<CompressResult> {
  if (typeof VideoEncoder === "undefined") throw new CompressError("no-webcodecs", "This browser can't encode video.");
  const caps = run.capabilities ?? (await capabilities());
  const lastBlobs = new Map<Attempt, Blob>();
  const info = await probe(file);
  if (!info.video) throw new CompressError("no-video", "No video track found in this file.");
  if (!info.video.canDecode) throw new CompressError("cannot-decode-video", `This browser can't read ${info.video.codec ?? "this"} video.`);
  const format = opts.format ?? "mp4";
  if (!caps.encode[format === "webm" ? "vp9" : "avc"]) throw new CompressError("no-video-encoder", `This browser can't encode ${format.toUpperCase()}.`);

  let p = plan(info, { ...opts, format }, caps);
  run.onPlan?.(p, info);
  if (opts.mode === "target" && !p.feasible) {
    throw new CompressError("target-too-small", "This video is too long to fit in that size, even at 360p.");
  }
  const isTarget = opts.mode === "target";
  // Target mode: must fit, so retry until it does. Auto / quality: some hardware encoders overshoot
  // badly on noisy footage, so allow one retry when the file is far bigger than we estimated.
  const limit = isTarget ? (opts.targetMB ?? 0) * MB : p.estimatedBytes * OVERSHOOT_TOLERANCE;
  const tries = isTarget ? maxAttempts : p.video.copy || opts.mode === "convert" ? 1 : 2;
  const attempts: Attempt[] = [];

  for (let i = 0; i < tries; i++) {
    const t0 = performance.now();
    const blob = await runOnce(file, info, p, run.onProgress && ((f) => run.onProgress!((i + f) / tries, i + 1)), run.signal);
    attempts.push({ plan: p, bytes: blob.size, seconds: (performance.now() - t0) / 1000 });
    const fits = blob.size <= limit;
    if (fits || i === tries - 1) {
      run.onProgress?.(1, i + 1);
      // Keep the smallest result we produced (a retry can't make things worse for the user).
      const best = attempts.reduce((a, b) => (b.bytes < a.bytes ? b : a));
      const bestBlob = best === attempts[attempts.length - 1] ? blob : lastBlobs.get(best)!;
      return { blob: bestBlob, bytes: best.bytes, info, attempts, hitTarget: isTarget ? best.bytes <= limit : true };
    }
    lastBlobs.set(attempts[attempts.length - 1]!, blob);
    p = nextAttempt(p, blob.size, isTarget ? limit : p.estimatedBytes);
  }
  throw new CompressError("unknown"); // unreachable
}
