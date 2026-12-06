"""
Transcribe any audio/video file using SYSTRAN faster-whisper (CTranslate2)
and export Remotion-compatible Caption JSON (public/captions.json) + SRT (public/captions.srt).

Usage:
    python scripts/transcribe.py public/sample.wav --model tiny --device cpu --compute-type int8
"""
import argparse
import json
from pathlib import Path
from faster_whisper import WhisperModel


def format_srt_time(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def main() -> None:
    parser = argparse.ArgumentParser(description="Faster-Whisper -> Remotion Captions pipeline")
    parser.add_argument("input", help="Path to audio or video file")
    parser.add_argument("--model", default="tiny", help="Whisper model size (tiny, base, small, medium, large-v3-turbo)")
    parser.add_argument("--device", default="cpu", help="cpu or cuda")
    parser.add_argument("--compute-type", default="int8", help="int8, float16, int8_float16")
    parser.add_argument("--language", default=None, help="Optional language code (e.g. id, en)")
    parser.add_argument("--out-dir", default="public", help="Output directory for captions.json and captions.srt")
    args = parser.parse_args()

    input_path = Path(args.input)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    model = WhisperModel(args.model, device=args.device, compute_type=args.compute_type)
    segments, info = model.transcribe(
        str(input_path),
        beam_size=5,
        language=args.language,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 300},
        word_timestamps=True,
    )

    segments = list(segments)
    print(f"Detected language: {info.language} ({info.language_probability:.2%}), duration: {info.duration:.2f}s")

    # Export Remotion-compatible Caption[] JSON (preserves leading spaces)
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

    json_path = out_dir / "captions.json"
    json_path.write_text(json.dumps(captions, ensure_ascii=False, indent=2), encoding="utf-8")

    srt_path = out_dir / "captions.srt"
    with srt_path.open("w", encoding="utf-8") as f:
        for idx, seg in enumerate(segments, 1):
            f.write(
                f"{idx}\n{format_srt_time(seg.start)} --> {format_srt_time(seg.end)}\n{seg.text.strip()}\n\n"
            )

    print(f"Wrote {len(captions)} captions -> {json_path} and {len(segments)} segments -> {srt_path}")


if __name__ == "__main__":
    main()
