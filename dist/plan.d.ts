/** 1 MB = 1,000,000 bytes. Smaller than a MiB, so a "10 MB" result fits either definition. */
export declare const MB = 1000000;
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
    encode: {
        avc: boolean;
        vp9: boolean;
        aac: boolean;
        opus: boolean;
    };
}
export type Mode = 
/** Pick sensible settings for a smaller file that still looks good. */
"auto"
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
export type PlanNote = "downscaled-for-target" | "fps-capped-for-target" | "target-too-small" | "audio-dropped-no-encoder" | "audio-copied-no-encoder" | "already-small";
export declare function shortSideOf(info: MediaInfo): number;
export declare function refBitrate(shortSide: number, fps: number | null): number;
/** Estimated source video bitrate: measured if we have it, else from file size. */
export declare function sourceVideoBitrate(info: MediaInfo): number;
export declare function plan(info: MediaInfo, opts: CompressOptions, caps: Capabilities): EncodePlan;
/**
 * After an attempt came out too big, scale the video bitrate down for the next try.
 * Audio stays the same, so only the video share of the overshoot is corrected.
 */
export declare function nextAttempt(prev: EncodePlan, actualBytes: number, targetBytes: number): EncodePlan;
/** Output width/height for a given short side, keeping aspect ratio (both even). */
export declare function outputSize(info: MediaInfo, shortSide: number): {
    width: number;
    height: number;
};
/** Rough "how long can a video be and still fit in X MB at this quality" helper for content pages. */
export declare function maxDurationFor(targetMB: number, videoBps: number, audioBps?: number): number;
/** Size in bytes for a duration and total bitrate (the file size calculator). */
export declare function fileSizeFor(durationSec: number, videoBps: number, audioBps?: number): number;
