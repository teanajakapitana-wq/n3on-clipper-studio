"""
Backend job runner for N3ON Short Studio App.
Supports BOTH:
  - Local Piper TTS (6 offline narrator presets)
  - External uploaded Voiceover (--vo-file .mp3/.wav/.m4a/.ogg)
Plus 5 built-in offline FFmpeg ambient music beds, typo-free script-aligned
Faster-Whisper word-level captions, and dynamic scene keyPoints extraction.
"""
import argparse
import difflib
import json
import os
import re
import subprocess
import wave
from pathlib import Path
from piper import PiperVoice, SynthesisConfig
from faster_whisper import WhisperModel

NARRATORS = {
    "id-news": {
        "model": "id_ID-news_tts-medium.onnx",
        "filter": "aresample=48000,volume=1.12",
    },
    "id-deep": {
        "model": "id_ID-news_tts-medium.onnx",
        "filter": "aresample=48000,rubberband=pitch=0.84,equalizer=f=120:t=q:w=1.0:g=4,equalizer=f=3200:t=q:w=1.2:g=2,volume=1.18",
    },
    "id-podcast": {
        "model": "id_ID-news_tts-medium.onnx",
        "filter": "aresample=48000,rubberband=pitch=0.93,equalizer=f=150:t=q:w=1.0:g=3,equalizer=f=4000:t=q:w=1.5:g=2.5,acompressor=threshold=-18dB:ratio=3:attack=5:release=60,volume=1.15",
    },
    "id-energetic": {
        "model": "id_ID-news_tts-medium.onnx",
        "filter": "aresample=48000,rubberband=pitch=1.11,equalizer=f=3500:t=q:w=1.2:g=2.5,volume=1.12",
    },
    "en-ryan": {
        "model": "en_US-ryan-medium.onnx",
        "filter": "aresample=48000,volume=1.12",
    },
    "en-amy": {
        "model": "en_US-amy-medium.onnx",
        "filter": "aresample=48000,volume=1.12",
    },
}

AMBIENT_PRESETS = {
    "warm-pad": {
        "expr": "0.045*sin(2*PI*110*t)+0.032*sin(2*PI*164.81*t)+0.024*sin(2*PI*220*t)+0.018*sin(2*PI*261.63*t)",
        "fx": "lowpass=f=480",
    },
    "cyber-pulse": {
        "expr": "(0.65+0.35*sin(2*PI*2*t))*(0.055*sin(2*PI*82.41*t)+0.035*sin(2*PI*123.47*t)+0.022*sin(2*PI*246.94*t)+0.014*sin(2*PI*329.63*t))",
        "fx": "lowpass=f=680",
    },
    "lofi-chill": {
        "expr": "(0.75+0.25*sin(2*PI*0.5*t))*(0.045*sin(2*PI*130.81*t)+0.032*sin(2*PI*155.56*t)+0.026*sin(2*PI*196.00*t)+0.020*sin(2*PI*233.08*t))",
        "fx": "lowpass=f=520,highpass=f=70",
    },
    "tension-dark": {
        "expr": "(0.7+0.3*sin(2*PI*0.35*t))*(0.065*sin(2*PI*65.41*t)+0.040*sin(2*PI*98.00*t)+0.025*sin(2*PI*138.59*t))",
        "fx": "lowpass=f=360",
    },
    "upbeat-arp": {
        "expr": "(0.55+0.45*abs(sin(2*PI*2.5*t)))*(0.042*sin(2*PI*146.83*t)+0.032*sin(2*PI*220.00*t)+0.024*sin(2*PI*293.66*t)+0.018*sin(2*PI*369.99*t))",
        "fx": "lowpass=f=760",
    },
}


def norm_word(w: str) -> str:
    return re.sub(r"[^a-z0-9]", "", w.lower())


def align_captions_to_script(captions: list[dict], script_text: str) -> list[dict]:
    """
    Replace Whisper typos with the exact ground-truth words from script_text
    while preserving Whisper's real word-level audio timestamps.
    """
    script_words = [w for w in re.split(r"\s+", script_text.strip()) if w]
    if not script_words or not captions:
        return captions

    w_norm = [norm_word(c["text"]) for c in captions]
    s_norm = [norm_word(w) for w in script_words]

    matcher = difflib.SequenceMatcher(None, w_norm, s_norm, autojunk=False)
    aligned: list[dict] = []

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                c = dict(captions[i1 + k])
                word = script_words[j1 + k]
                c["text"] = word if not aligned else " " + word
                aligned.append(c)
        elif tag == "replace":
            # Map script words j1..j2 across the exact time window of captions i1..i2
            t_start = captions[i1]["startMs"]
            t_end = captions[i2 - 1]["endMs"]
            count = j2 - j1
            span = max(120, t_end - t_start)
            step = span / count
            for k in range(count):
                ws = int(round(t_start + k * step))
                we = int(round(t_start + (k + 1) * step))
                word = script_words[j1 + k]
                aligned.append({
                    "text": word if not aligned else " " + word,
                    "startMs": ws,
                    "endMs": max(ws + 40, we),
                    "timestampMs": int(round((ws + we) / 2)),
                    "confidence": 1.0,
                })
        elif tag == "insert":
            # Script words missed by Whisper: attach tiny slice next to neighbor
            ref_ms = aligned[-1]["endMs"] if aligned else (captions[i1]["startMs"] if i1 < len(captions) else 0)
            for k in range(j2 - j1):
                word = script_words[j1 + k]
                ws = ref_ms + k * 140
                we = ws + 140
                aligned.append({
                    "text": word if not aligned else " " + word,
                    "startMs": ws,
                    "endMs": we,
                    "timestampMs": int(round((ws + we) / 2)),
                    "confidence": 1.0,
                })
        # tag == "delete": hallucinated extra Whisper tokens are dropped

    return aligned if aligned else captions


def extract_key_points(text: str) -> list[str]:
    """Split script into 3 crisp, readable highlight points for middle scenes."""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text.strip()) if len(s.strip()) > 12]
    if not sentences:
        return ["Fokus pada satu tujuan utama", "Bangun sistem yang konsisten", "Eksekusi dan evaluasi setiap minggu"]
    if len(sentences) <= 3:
        return sentences
    # Skip first (hook) and last (CTA) if we have 5+ sentences so middle scenes show the core body
    body = sentences[1:-1] if len(sentences) >= 5 else sentences
    # Group body evenly into 3 points
    n = len(body)
    picks = [body[0], body[n // 2], body[-1]] if n >= 3 else body
    return [p[:130].rstrip() + ("..." if len(p) > 130 else "") for p in picks]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--script", default=None, help="Narration script text")
    parser.add_argument("--script-file", default=None, help="Path to UTF-8 text file containing narration script")
    parser.add_argument("--vo-file", default=None, help="Optional external VO audio file (.mp3/.wav/.m4a/.ogg)")
    parser.add_argument("--narrator", default="id-news", choices=list(NARRATORS.keys()), help="Narrator preset")
    parser.add_argument("--speed", type=float, default=0.78, help="Piper length_scale (lower = faster)")
    parser.add_argument("--ambient-style", default="warm-pad", choices=["none", *AMBIENT_PRESETS.keys()], help="Ambient bed style")
    parser.add_argument("--ambient-vol", type=float, default=1.0, help="Ambient volume multiplier (0.2..2.5)")
    parser.add_argument("--job-id", required=True, help="Unique job id")
    parser.add_argument("--whisper-model", default="base", help="Whisper model size")
    parser.add_argument("--language", default="id", help="Language code")
    args = parser.parse_args()

    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    root = Path(__file__).resolve().parent.parent
    voices_dir = root / "voices"
    public_dir = root / "public"
    jobs_dir = public_dir / "jobs"
    jobs_dir.mkdir(parents=True, exist_ok=True)

    raw_wav = jobs_dir / f"{args.job_id}-raw.wav"
    final_wav = jobs_dir / f"{args.job_id}-audio.wav"
    captions_json = jobs_dir / f"{args.job_id}-captions.json"

    script_text = Path(args.script_file).read_text(encoding="utf-8").strip() if args.script_file else (args.script or "").strip()
    use_external_vo = bool(args.vo_file and Path(args.vo_file).exists())

    if use_external_vo:
        print(f"[1/3] Using external uploaded VO: {Path(args.vo_file).name}...", flush=True)
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error",
                "-i", str(args.vo_file),
                "-ac", "1", "-ar", "22050",
                str(raw_wav),
            ],
            check=True,
        )
        vo_filter = "aresample=48000,volume=1.12"
    else:
        preset = NARRATORS[args.narrator]
        model_onnx = voices_dir / preset["model"]
        if not model_onnx.exists():
            raise FileNotFoundError(f"Piper voice model not found at {model_onnx}")
        if not script_text:
            raise ValueError("Script text is empty and no external VO was uploaded")

        print(f"[1/3] Synthesizing voiceover ({args.narrator}) with Piper TTS...", flush=True)
        voice = PiperVoice.load(str(model_onnx))
        syn_config = SynthesisConfig(
            volume=1.0,
            length_scale=max(0.55, min(1.4, args.speed)),
            noise_scale=0.667,
            noise_w_scale=0.8,
            normalize_audio=True,
        )
        with wave.open(str(raw_wav), "wb") as wf:
            voice.synthesize_wav(script_text, wf, syn_config=syn_config)
        vo_filter = preset["filter"]

    probe = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(raw_wav),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    vo_dur = float(probe.stdout.strip())
    total_dur = round(vo_dur + 1.0, 2)

    print(f"[2/3] Mixing 48kHz stereo ({total_dur}s, ambient={args.ambient_style})...", flush=True)
    vo_chain = f"{vo_filter},apad=pad_dur=1.0"
    if args.ambient_style != "none" and args.ambient_style in AMBIENT_PRESETS:
        amb = AMBIENT_PRESETS[args.ambient_style]
        amb_vol = max(0.1, min(3.0, args.ambient_vol))
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", str(raw_wav),
            "-f", "lavfi", "-t", str(total_dur),
            "-i", f"aevalsrc={amb['expr']}:s=48000",
            "-filter_complex",
            f"[0:a]{vo_chain}[vo];"
            f"[1:a]{amb['fx']},volume={amb_vol:.2f},afade=t=in:st=0:d=1.0,afade=t=out:st={max(0.5, total_dur - 1.5)}:d=1.5[bed];"
            f"[vo][bed]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[out]",
            "-map", "[out]", "-ac", "2", "-ar", "48000",
            str(final_wav),
        ]
    else:
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", str(raw_wav),
            "-af", f"{vo_chain},alimiter=limit=0.95",
            "-ac", "2", "-ar", "48000",
            str(final_wav),
        ]
    subprocess.run(cmd, check=True)

    print("[3/3] Extracting & aligning typo-free captions with Faster-Whisper...", flush=True)
    wmodel = WhisperModel(args.whisper_model, device="cpu", compute_type="int8")
    lang = None if args.language == "auto" else args.language
    segments, info = wmodel.transcribe(
        str(raw_wav),
        beam_size=5,
        language=lang,
        initial_prompt=script_text[:400] if script_text else None,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 250},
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

    # Align against ground-truth script to eliminate Whisper typos
    if script_text and not use_external_vo:
        captions = align_captions_to_script(captions, script_text)

    captions_json.write_text(json.dumps(captions, ensure_ascii=False, indent=2), encoding="utf-8")

    full_text_for_points = script_text if (script_text and not use_external_vo) else " ".join(s.text.strip() for s in segments)
    key_points = extract_key_points(full_text_for_points)

    meta = {
        "audioFile": f"jobs/{args.job_id}-audio.wav",
        "captionsFile": f"jobs/{args.job_id}-captions.json",
        "durationSec": total_dur,
        "durationInFrames": max(60, int(round(total_dur * 30))),
        "wordCount": len(captions),
        "language": info.language,
        "narrator": "custom-vo" if use_external_vo else args.narrator,
        "ambientStyle": args.ambient_style,
        "keyPoints": key_points,
    }
    print("JOB_META:" + json.dumps(meta, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
