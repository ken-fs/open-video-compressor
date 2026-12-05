import { type Capabilities, type CompressOptions, type EncodePlan, type MediaInfo } from "./plan.js";
export type ErrorCode = "no-webcodecs" | "unsupported-input" | "no-video" | "cannot-decode-video" | "no-video-encoder" | "target-too-small" | "out-of-memory" | "canceled" | "unknown";
export declare class CompressError extends Error {
    code: ErrorCode;
    constructor(code: ErrorCode, message?: string);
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
/** Which encoders this browser has. Cached after the first call. */
export declare function capabilities(): Promise<Capabilities>;
export interface SupportReport extends Capabilities {
    webcodecs: boolean;
    /** Can this browser compress to MP4 at all? */
    mp4: boolean;
    webm: boolean;
}
export declare function support(): Promise<SupportReport>;
/** Read duration, size, codecs, frame rate and bitrate. Fast: only reads headers and a sample of packets. */
export declare function probe(file: Blob): Promise<MediaInfo>;
/**
 * Compress one file. In "target" mode it re-encodes (up to `maxAttempts` times) until the result fits.
 */
export declare function compress(file: Blob, opts: CompressOptions, run?: RunOptions, maxAttempts?: number): Promise<CompressResult>;
