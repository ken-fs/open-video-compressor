#!/usr/bin/env bash
# Generates synthetic test clips (needs ffmpeg with libx264, libvpx, and on macOS hevc_videotoolbox).
# Noise is added on purpose: it is the hardest case for an encoder's rate control.
set -euo pipefail
out=${1:-samples}; mkdir -p "$out"; cd "$out"
q=(-hide_banner -loglevel error -y)
ffmpeg "${q[@]}" -f lavfi -i "testsrc2=size=3840x2160:rate=30,noise=alls=12:allf=t" -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 10 -c:v hevc_videotoolbox -b:v 40M -tag:v hvc1 -c:a aac -b:a 192k hevc-4k.mov
ffmpeg "${q[@]}" -f lavfi -i "testsrc2=size=1920x1080:rate=60,noise=alls=15:allf=t" -f lavfi -i "sine=frequency=330:sample_rate=48000" -t 30 -c:v libx264 -preset veryfast -b:v 20M -pix_fmt yuv420p -c:a aac -b:a 192k h264-1080p60.mp4
ffmpeg "${q[@]}" -f lavfi -i "testsrc2=size=1920x1080:rate=30,noise=alls=10:allf=t" -f lavfi -i "sine=frequency=550:sample_rate=48000" -t 30 -c:v libx264 -preset veryfast -b:v 12M -pix_fmt yuv420p -c:a aac -b:a 160k h264-1080p30.mkv
ffmpeg "${q[@]}" -f lavfi -i "testsrc2=size=1280x720:rate=30,noise=alls=8:allf=t" -f lavfi -i "sine=frequency=660:sample_rate=48000" -t 20 -c:v libvpx-vp9 -deadline realtime -cpu-used 8 -b:v 4M -c:a libopus -b:a 128k vp9-720p.webm
ffmpeg "${q[@]}" -f lavfi -i "testsrc2=size=1080x1920:rate=30,noise=alls=10:allf=t" -f lavfi -i "sine=frequency=500:sample_rate=48000" -t 15 -c:v libx264 -preset veryfast -b:v 10M -pix_fmt yuv420p -c:a aac -b:a 128k h264-portrait.mp4
ls -la
