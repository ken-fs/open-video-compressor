// Pure planning logic: no browser APIs here, so it is easy to test and reuse.
// Everything that decides "what bitrate / size / frame rate do we encode at" lives in this file.

/** 1 MB = 1,000,000 bytes. Smaller than a MiB, so a "10 MB" result fits either definition. */
export const MB = 1_000_000;

export type OutputFormat = "mp4" | "webm";
export type VideoCodec = "avc" | "vp9";
export type AudioCodec = "aac" | "opus";

export interface MediaInfo {
  sizeBytes: number;
  durationSec: number;
  container: string;
  video: {
    codec: string | null;
    width: number;
    height: number;
    fps: number | null;
    bitrate: number | null;
    canDecode: boolean;
  } | null;
  audio: {
    codec: string | null;
    channels: number;
    sampleRate: number;
    bitrate: number | null;
    canDecode: boolean;
  } | null;
}

export interface Capabilities {
  encode: { avc: boolean; vp9: boolean; aac: boolean; opus: boolean };
}

export type Mode =
  /** Pick sensible settings for a smaller file that still looks good. */
  | "auto"
  /** Hit a file size: the output must be <= targetMB. */
  | "target"
  /** A 0–1 slider between "smallest file" and "best quality". */
  | "quality"
  /** Change format, keep quality. Copies streams untouched when possible. */
  | "convert";

export interface CompressOptions {
  mode: Mode;
  targetMB?: number;
  /** 0 = smallest file, 1 = best quality. Only for mode "quality". */
  quality?: number;
  /** Cap the short side of the video (1080 = 1080p). null/undefined = keep. */
  maxShortSide?: number | null;
  /** Cap the frame rate. null/undefined = keep. */
  maxFps?: number | null;
  format?: OutputFormat;
  mute?: boolean;
}

export interface EncodePlan {
  format: OutputFormat;
  durationSec: number;
  video: {
    /** true = copy the original video packets without re-encoding. */
    copy: boolean;
    codec: VideoCodec;
    /** Short side in pixels after scaling (even number). */
    shortSide: number;
    /** Output frame rate, or null to keep the source rate. */
    fps: number | null;
    bitrate: number;
  };
  audio: {
    action: "copy" | "encode" | "drop";
    codec?: AudioCodec;
    bitrate: number;
  };
  estimatedBytes: number;
  /** For target mode: false means the target is too small even at the lowest settings. */
  feasible: boolean;
  /** Machine-readable notes the UI can turn into plain-language messages. */
  notes: PlanNote[];
}

export type PlanNote =
  | "downscaled-for-target"
  | "fps-capped-for-target"
  | "target-too-small"
  | "audio-dropped-no-encoder"
  | "audio-copied-no-encoder"
  | "already-small";

/** Reference bitrates (bits/s) at ~30 fps that look good for typical footage, by short side. */
const REF_BPS: [number, number][] = [
  [2160, 12_000_000],
  [1440, 8_000_000],
  [1080, 4_500_000],
  [720, 2_500_000],
  [480, 1_200_000],
  [360, 700_000],
];

/** Lowest bitrate we are willing to use at each size before stepping down a size. */
const FLOOR_BPS: [number, number][] = [
  [1080, 1_200_000],
  [720, 600_000],
  [480, 300_000],
  [360, 180_000],
];

const LADDER = [2160, 1440, 1080, 720, 480, 360];
const MUX_OVERHEAD = 1.02;
/** Safety margin for target mode: aim a bit under the target. */
const TARGET_MARGIN = 0.94;

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function shortSideOf(info: MediaInfo): number {
  if (!info.video) return 0;
  return Math.min(info.video.width, info.video.height);
}

export function refBitrate(shortSide: number, fps: number | null): number {
  const step = REF_BPS.find(([side]) => shortSide >= side) ?? REF_BPS[REF_BPS.length - 1]!;
  // Scale smoothly for in-between sizes (e.g. 1600x900 sits between 720p and 1080p).
  let bps = step[0] === shortSide ? step[1] : Math.round(step[1] * (shortSide / step[0]) ** 1.5);
  if (fps && fps > 32) bps = Math.round(bps * 1.4);
  return bps;
}

function floorBitrate(shortSide: number): number {
  for (const [side, rate] of FLOOR_BPS) if (shortSide >= side) return rate;
  return FLOOR_BPS[FLOOR_BPS.length - 1]![1];
}

/** Estimated source video bitrate: measured if we have it, else from file size. */
export function sourceVideoBitrate(info: MediaInfo): number {
  if (info.video?.bitrate && Number.isFinite(info.video.bitrate)) return info.video.bitrate;
  const total = info.durationSec > 0 ? (info.sizeBytes * 8) / info.durationSec : 0;
  const audio = info.audio ? (info.audio.bitrate ?? 128_000) : 0;
  return Math.max(0, total - audio);
}

const MP4_COPYABLE_AUDIO = new Set(["aac", "opus", "mp3"]);
const WEBM_COPYABLE_AUDIO = new Set(["opus", "vorbis"]);

function planAudio(
  info: MediaInfo,
  opts: CompressOptions,
  format: OutputFormat,
  caps: Capabilities,
  notes: PlanNote[],
): EncodePlan["audio"] {
  if (!info.audio || opts.mute) return { action: "drop", bitrate: 0 };
  const src = info.audio.codec ?? "";
  const copyable = (format === "mp4" ? MP4_COPYABLE_AUDIO : WEBM_COPYABLE_AUDIO).has(src);
  const srcBps = info.audio.bitrate ?? 128_000;
  const wantSmall = opts.mode === "target" && srcBps > 160_000;
  const preferred: AudioCodec = format === "webm" ? "opus" : "aac";
  const encoder: AudioCodec | null = caps.encode[preferred]
    ? preferred
    : format === "mp4" && caps.encode.opus
      ? "opus" // MP4 can carry Opus; Firefox has no AAC encoder.
      : null;

  // Prefer AAC over copying Opus into MP4 when the browser can encode AAC:
  // QuickTime and older Apple devices often mute Opus-in-MP4. Firefox falls back to copy below.
  const wantAacOverOpus = format === "mp4" && src === "opus" && caps.encode.aac;
  if (copyable && !wantSmall && !wantAacOverOpus) return { action: "copy", bitrate: srcBps };
  if (encoder) return { action: "encode", codec: encoder, bitrate: opts.mode === "target" ? 96_000 : 128_000 };
  if (copyable) {
    notes.push("audio-copied-no-encoder");
    return { action: "copy", bitrate: srcBps };
  }
  notes.push("audio-dropped-no-encoder");
  return { action: "drop", bitrate: 0 };
}

export function plan(info: MediaInfo, opts: CompressOptions, caps: Capabilities): EncodePlan {
  if (!info.video) throw new Error("plan() needs a video track");
  const notes: PlanNote[] = [];
  const format: OutputFormat = opts.format ?? "mp4";
  const codec: VideoCodec = format === "webm" ? "vp9" : "avc";
  const dur = Math.max(info.durationSec, 0.1);
  const srcSide = shortSideOf(info);
  const srcFps = info.video.fps;
  const srcBps = sourceVideoBitrate(info);
  const audio = planAudio(info, opts, format, caps, notes);

  // Target mode is for sharing (Discord, email, chat): 1080p is plenty and plays everywhere.
  const defaultCap = opts.mode === "target" || opts.mode === "auto" ? 1080 : Infinity;
  let shortSide = even(Math.min(srcSide, opts.maxShortSide ?? defaultCap));
  let fps: number | null = opts.maxFps && srcFps && srcFps > opts.maxFps + 0.5 ? opts.maxFps : null;
  let bitrate: number;
  let copy = false;
  let feasible = true;

  switch (opts.mode) {
    case "convert": {
      const sameCodec = (info.video.codec ?? "") === codec;
      copy = sameCodec && shortSide === even(srcSide) && fps === null;
      bitrate = Math.round(Math.min(srcBps || Infinity, refBitrate(shortSide, fps ?? srcFps) * 1.5));
      break;
    }
    case "quality": {
      const q = Math.min(1, Math.max(0, opts.quality ?? 0.5));
      bitrate = Math.round(refBitrate(shortSide, fps ?? srcFps) * (0.35 + 0.9 * q));
      if (srcBps) bitrate = Math.min(bitrate, Math.round(srcBps * 0.9));
      break;
    }
    case "target": {
      const targetBytes = (opts.targetMB ?? 10) * MB;
      const usableBits = targetBytes * 8 * TARGET_MARGIN / MUX_OVERHEAD;
      bitrate = Math.floor((usableBits - audio.bitrate * dur) / dur);
      // Already under the target and nothing else to change? Re-encode lightly anyway, but say so.
      if (info.sizeBytes <= targetBytes) notes.push("already-small");
      if (srcBps) bitrate = Math.min(bitrate, Math.round(srcBps * 0.95));
      // High frame rate eats bits: drop to 30 fps when the budget is tight.
      if (fps === null && srcFps && srcFps > 32 && bitrate < floorBitrate(Math.min(shortSide, 1080)) * 2) {
        fps = 30;
        notes.push("fps-capped-for-target");
      }
      // Step down the resolution ladder until the bitrate is watchable.
      const startSide = shortSide;
      for (const side of [startSide, ...LADDER.filter((s) => s < startSide)]) {
        shortSide = side;
        if (bitrate >= floorBitrate(side)) break;
      }
      if (shortSide < startSide) notes.push("downscaled-for-target");
      if (bitrate < floorBitrate(shortSide) * 0.5) {
        feasible = false;
        notes.push("target-too-small");
      }
      bitrate = Math.max(bitrate, 50_000);
      break;
    }
    case "auto":
    default: {
      const ref = refBitrate(shortSide, fps ?? srcFps);
      bitrate = srcBps ? Math.min(ref, Math.round(srcBps * 0.6)) : ref;
      break;
    }
  }

  const estimatedBytes = copy
    ? Math.round((srcBps * dur) / 8 + (audio.bitrate * dur) / 8)
    : Math.round(((bitrate + audio.bitrate) * dur / 8) * MUX_OVERHEAD);

  return {
    format,
    durationSec: dur,
    video: { copy, codec, shortSide, fps, bitrate },
    audio,
    estimatedBytes,
    feasible,
    notes,
  };
}

/**
 * After an attempt came out too big, scale the video bitrate down for the next try.
 * Audio stays the same, so only the video share of the overshoot is corrected.
 */
export function nextAttempt(prev: EncodePlan, actualBytes: number, targetBytes: number): EncodePlan {
  const audioBytes = (prev.audio.bitrate * prev.durationSec) / 8;
  const videoActual = Math.max(1, actualBytes - audioBytes);
  const videoBudget = Math.max(1, targetBytes * TARGET_MARGIN - audioBytes);
  const bitrate = Math.max(50_000, Math.floor(prev.video.bitrate * (videoBudget / videoActual) * 0.97));
  return {
    ...prev,
    video: { ...prev.video, copy: false, bitrate },
    estimatedBytes: Math.round(((bitrate + prev.audio.bitrate) * prev.durationSec / 8) * MUX_OVERHEAD),
  };
}

/** Output width/height for a given short side, keeping aspect ratio (both even). */
export function outputSize(info: MediaInfo, shortSide: number): { width: number; height: number } {
  const v = info.video!;
  const landscape = v.width >= v.height;
  const srcShort = Math.min(v.width, v.height);
  const srcLong = Math.max(v.width, v.height);
  const long = even((srcLong * shortSide) / srcShort);
  return landscape ? { width: long, height: shortSide } : { width: shortSide, height: long };
}

/** Rough "how long can a video be and still fit in X MB at this quality" helper for content pages. */
export function maxDurationFor(targetMB: number, videoBps: number, audioBps = 96_000): number {
  return (targetMB * MB * 8 * TARGET_MARGIN) / MUX_OVERHEAD / (videoBps + audioBps);
}

/** Size in bytes for a duration and total bitrate (the file size calculator). */
export function fileSizeFor(durationSec: number, videoBps: number, audioBps = 0): number {
  return ((videoBps + audioBps) * durationSec) / 8;
}
