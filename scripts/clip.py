"""
N3ON Auto-Clipper CLI:
1. Cuts a clip (start..end) from any source video using ffmpeg into public/clip.mp4 (or uses full video).
2. Transcribes the clip with SYSTRAN faster-whisper (Silero VAD + word timestamps) into public/captions.json & public/captions.srt.
3. Writes public/clip-meta.json with exact durationInFrames so Remotion Studio matches the clip length.

Usage:
    python scripts/clip.py path/to/video.mp4 --start 00:00:10 --duration 15 --model small --device cpu --compute-type int8
"""
import argparse
import json
import shutil
import subprocess
from pathlib import Path
from faster_whisper import WhisperModel


def format_srt_time(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def cut_video(src: Path, dst: Path, start: str | None, duration: float | None) -> None:
    cmd = ["ffmpeg", "-y"]
    if start:
        cmd += ["-ss", start]
    cmd += ["-i", str(src)]
    if duration:
        cmd += ["-t", str(duration)]
    cmd += [
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "20",
        "-c:a", "aac",
        "-ar", "48000",
        "-movflags", "+faststart",
        str(dst),
    ]
    subprocess.run(cmd, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Cut video clip + transcribe with faster-whisper for Remotion")
    parser.add_argument("input", help="Source video/audio path")
    parser.add_argument("--start", default=None, help="Start timestamp (e.g. 00:00:15 or 15)")
    parser.add_argument("--duration", type=float, default=None, help="Clip duration in seconds")
    parser.add_argument("--model", default="tiny", help="Whisper model size")
    parser.add_argument("--device", default="cpu", help="cpu or cuda")
    parser.add_argument("--compute-type", default="int8", help="int8, float16, int8_float16")
    parser.add_argument("--language", default=None, help="Optional language code (e.g. id, en)")
    parser.add_argument("--fps", type=int, default=30, help="Target Remotion FPS")
    parser.add_argument("--out-dir", default="public", help="Remotion public directory")
    args = parser.parse_args()

    src = Path(args.input).resolve()
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    is_audio_only = src.suffix.lower() in {".wav", ".mp3", ".m4a", ".flac", ".ogg"}
    if is_audio_only:
        media_name = f"clip{src.suffix.lower()}"
        media_dst = out_dir / media_name
        shutil.copy2(src, media_dst)
    else:
        media_name = "clip.mp4"
        media_dst = out_dir / media_name
        cut_video(src, media_dst, args.start, args.duration)

    model = WhisperModel(args.model, device=args.device, compute_type=args.compute_type)
    segments, info = model.transcribe(
        str(media_dst),
        beam_size=5,
        language=args.language,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 300},
        word_timestamps=True,
    )
    segments = list(segments)

    captions = []
    for seg in segments:
        for w in (seg.words or []):
            start_ms = int(round(w.start * 1000))
            end_ms = int(round(w.end * 1000))
            text = w.word if captions else w.word.lstrip()
            captions.append({
                "text": text,
                "startMs": start_ms,
                "endMs": end_ms,
                "timestampMs": int(round((start_ms + end_ms) / 2)),
                "confidence": round(float(w.probability), 4),
            })

    (out_dir / "captions.json").write_text(json.dumps(captions, ensure_ascii=False, indent=2), encoding="utf-8")
    with (out_dir / "captions.srt").open("w", encoding="utf-8") as f:
        for idx, seg in enumerate(segments, 1):
            f.write(f"{idx}\n{format_srt_time(seg.start)} --> {format_srt_time(seg.end)}\n{seg.text.strip()}\n\n")

    meta = {
        "mediaFile": media_name,
        "isVideo": not is_audio_only,
        "durationSec": round(float(info.duration), 3),
        "durationInFrames": max(30, int(round(info.duration * args.fps)) + 5),
        "language": info.language,
        "wordCount": len(captions),
    }
    (out_dir / "clip-meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"Clip ready: {meta}")


if __name__ == "__main__":
    main()
