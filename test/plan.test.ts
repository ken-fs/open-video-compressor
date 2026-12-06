import { describe, expect, it } from "vitest";
import { MB, fileSizeFor, nextAttempt, outputSize, plan, refBitrate, type Capabilities, type MediaInfo } from "../src/plan.js";

const ALL: Capabilities = { encode: { avc: true, vp9: true, aac: true, opus: true } };
const FIREFOX: Capabilities = { encode: { avc: true, vp9: true, aac: false, opus: true } };

function clip(over: Partial<MediaInfo> & { w?: number; h?: number; fps?: number; vbps?: number } = {}): MediaInfo {
  const { w = 1920, h = 1080, fps = 30, vbps = 20_000_000, ...rest } = over;
  const durationSec = rest.durationSec ?? 30;
  return {
    sizeBytes: Math.round(((vbps + 192_000) * durationSec) / 8),
    durationSec,
    container: "MP4",
    video: { codec: "avc", width: w, height: h, fps, bitrate: vbps, canDecode: true },
    audio: { codec: "aac", channels: 2, sampleRate: 48000, bitrate: 192_000, canDecode: true },
    ...rest,
  };
}

describe("target mode", () => {
  it("budgets bitrate so the estimate lands under the target", () => {
    const p = plan(clip(), { mode: "target", targetMB: 10 }, ALL);
    expect(p.feasible).toBe(true);
    expect(p.estimatedBytes).toBeLessThanOrEqual(10 * MB);
    expect(p.estimatedBytes).toBeGreaterThan(8 * MB);
    expect(p.audio).toEqual({ action: "encode", codec: "aac", bitrate: 96_000 });
  });

  it("drops 60 fps to 30 when the budget is tight", () => {
    const p = plan(clip({ fps: 60 }), { mode: "target", targetMB: 10 }, ALL);
    expect(p.video.fps).toBe(30);
    expect(p.notes).toContain("fps-capped-for-target");
  });

  it("keeps 60 fps when there is plenty of room", () => {
    const p = plan(clip({ fps: 60, durationSec: 5 }), { mode: "target", targetMB: 50 }, ALL);
    expect(p.video.fps).toBeNull();
  });

  it("steps down resolution for long videos", () => {
    const p = plan(clip({ durationSec: 180 }), { mode: "target", targetMB: 10 }, ALL);
    expect(p.video.shortSide).toBeLessThan(1080);
    expect(p.notes).toContain("downscaled-for-target");
    expect(p.feasible).toBe(true);
  });

  it("does not jump straight to a ladder step from an odd source size", () => {
    const p = plan(clip({ w: 1600, h: 900, durationSec: 10 }), { mode: "target", targetMB: 25 }, ALL);
    expect(p.video.shortSide).toBe(900);
  });

  it("says when a target is impossible", () => {
    const p = plan(clip({ durationSec: 3600 }), { mode: "target", targetMB: 10 }, ALL);
    expect(p.feasible).toBe(false);
    expect(p.notes).toContain("target-too-small");
  });

  it("never asks for more bitrate than the source has", () => {
    const p = plan(clip({ vbps: 1_000_000, durationSec: 10 }), { mode: "target", targetMB: 100 }, ALL);
    expect(p.video.bitrate).toBeLessThanOrEqual(1_000_000);
    expect(p.notes).toContain("already-small");
  });
});

describe("audio", () => {
  it("copies AAC when Firefox has no AAC encoder instead of dropping it", () => {
    const p = plan(clip({ durationSec: 10 }), { mode: "auto" }, FIREFOX);
    expect(p.audio.action).toBe("copy");
  });

  it("uses Opus inside MP4 when it must re-encode and AAC is missing", () => {
    const p = plan(clip(), { mode: "target", targetMB: 10 }, FIREFOX);
    expect(p.audio).toMatchObject({ action: "encode", codec: "opus" });
  });

  it("drops audio when muted", () => {
    expect(plan(clip(), { mode: "auto", mute: true }, ALL).audio.action).toBe("drop");
  });

  it("re-encodes AAC to Opus for WebM", () => {
    expect(plan(clip(), { mode: "auto", format: "webm" }, ALL).audio).toMatchObject({ action: "encode", codec: "opus" });
  });

  it("re-encodes Opus to AAC for MP4 when AAC encoder is available", () => {
    const webm = clip({
      container: "WebM",
      video: { codec: "vp9", width: 1280, height: 720, fps: 30, bitrate: 1_500_000, canDecode: true },
      audio: { codec: "opus", channels: 2, sampleRate: 48000, bitrate: 128_000, canDecode: true },
    });
    expect(plan(webm, { mode: "convert", format: "mp4" }, ALL).audio).toMatchObject({ action: "encode", codec: "aac" });
  });

  it("copies Opus into MP4 on Firefox when AAC encoder is missing", () => {
    const webm = clip({
      container: "WebM",
      video: { codec: "vp9", width: 1280, height: 720, fps: 30, bitrate: 1_500_000, canDecode: true },
      audio: { codec: "opus", channels: 2, sampleRate: 48000, bitrate: 128_000, canDecode: true },
    });
    expect(plan(webm, { mode: "convert", format: "mp4" }, FIREFOX).audio.action).toBe("copy");
  });
});

describe("other modes", () => {
  it("auto caps 4K at 1080p", () => {
    const p = plan(clip({ w: 3840, h: 2160, vbps: 40_000_000 }), { mode: "auto" }, ALL);
    expect(p.video.shortSide).toBe(1080);
    expect(p.video.bitrate).toBe(refBitrate(1080, 30));
  });

  it("auto never inflates a low-bitrate source", () => {
    const p = plan(clip({ vbps: 2_000_000 }), { mode: "auto" }, ALL);
    expect(p.video.bitrate).toBe(1_200_000);
  });

  it("convert copies H.264 into MP4 without re-encoding", () => {
    const p = plan(clip(), { mode: "convert", format: "mp4" }, ALL);
    expect(p.video.copy).toBe(true);
  });

  it("convert re-encodes when the codec has to change", () => {
    expect(plan(clip(), { mode: "convert", format: "webm" }, ALL).video.copy).toBe(false);
  });

  it("quality slider goes up with the slider", () => {
    const low = plan(clip(), { mode: "quality", quality: 0 }, ALL).video.bitrate;
    const high = plan(clip(), { mode: "quality", quality: 1 }, ALL).video.bitrate;
    expect(high).toBeGreaterThan(low * 2);
  });

  it("honours a resolution cap", () => {
    expect(plan(clip(), { mode: "auto", maxShortSide: 720 }, ALL).video.shortSide).toBe(720);
  });
});

describe("retry", () => {
  it("shrinks bitrate in proportion to the overshoot", () => {
    const p = plan(clip(), { mode: "target", targetMB: 10 }, ALL);
    const next = nextAttempt(p, 19 * MB, 10 * MB);
    expect(next.video.bitrate).toBeLessThan(p.video.bitrate * 0.55);
    expect(next.video.bitrate).toBeGreaterThan(p.video.bitrate * 0.4);
  });
});

describe("helpers", () => {
  it("keeps aspect ratio and even sizes", () => {
    expect(outputSize(clip({ w: 3840, h: 2160 }), 720)).toEqual({ width: 1280, height: 720 });
    expect(outputSize(clip({ w: 1080, h: 1920 }), 720)).toEqual({ width: 720, height: 1280 });
  });

  it("file size calculator", () => {
    expect(fileSizeFor(60, 8_000_000)).toBe(60_000_000);
  });
});

describe("resolution defaults", () => {
  it("target mode caps 4K at 1080p unless asked otherwise", () => {
    const info = clip({ w: 3840, h: 2160, vbps: 40_000_000, durationSec: 10 });
    expect(plan(info, { mode: "target", targetMB: 50 }, ALL).video.shortSide).toBe(1080);
    expect(plan(info, { mode: "target", targetMB: 50, maxShortSide: 2160 }, ALL).video.shortSide).toBe(2160);
  });

  it("convert keeps the original resolution", () => {
    expect(plan(clip({ w: 3840, h: 2160 }), { mode: "convert" }, ALL).video.shortSide).toBe(2160);
  });
});
