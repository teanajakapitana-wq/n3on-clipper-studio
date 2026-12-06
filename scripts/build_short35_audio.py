"""
Generates the 35-second Indonesian voiceover using Piper TTS (id_ID-news_tts-medium),
adds a subtle ambient synth bed via ffmpeg, and transcribes word-level captions
using SYSTRAN faster-whisper into public/captions-short35.json.
"""
import json
import subprocess
import wave
from pathlib import Path
from piper import PiperVoice, SynthesisConfig
from faster_whisper import WhisperModel

SCRIPT_TEXT = (
    "Stop habiskan berjam-jam cuma buat edit video short secara manual. "
    "Sekarang kamu bisa bikin video vertikal full otomatis, seratus persen lokal di laptop sendiri, tanpa bayar biaya API. "
    "Cukup gabungkan tiga alat open source ini. "
    "Pertama, Piper TTS untuk bikin suara narasi natural secara offline. "
    "Kedua, Faster Whisper untuk ekstrak subtitle akurat per kata dalam hitungan detik. "
    "Ketiga, Remotion untuk merakit animasi, visual, dan teks langsung jadi video full HD seribu delapan puluh P. "
    "Sekali ketik perintah di terminal, video siap upload ke TikTok, Reels, dan YouTube Shorts. "
    "Simpan video ini sekarang biar nggak lupa stack-nya, dan langsung coba bangun pipeline kamu hari ini."
)


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    voices_dir = root / "voices"
    public_dir = root / "public"
    voices_dir.mkdir(exist_ok=True)
    public_dir.mkdir(exist_ok=True)

    model_onnx = voices_dir / "id_ID-news_tts-medium.onnx"
    raw_wav = public_dir / "vo-short35-raw.wav"
    final_wav = public_dir / "short35-audio.wav"

    # 1. Generate Indonesian neural voiceover with Piper
    voice = PiperVoice.load(str(model_onnx))
    syn_config = SynthesisConfig(
        volume=1.0,
        length_scale=0.76,   # punchy short-form pacing (~35-38s)
        noise_scale=0.667,
        noise_w_scale=0.8,
        normalize_audio=True,
    )
    with wave.open(str(raw_wav), "wb") as wf:
        voice.synthesize_wav(SCRIPT_TEXT, wf, syn_config=syn_config)

    # Probe exact voiceover duration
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
    total_dur = round(vo_dur + 1.0, 2)  # 1s clean tail

    # 2. Resample VO to 48kHz stereo & mix subtle warm ambient chord bed underneath
    ffmpeg_cmd = [
        "ffmpeg", "-y",
        "-i", str(raw_wav),
        "-f", "lavfi", "-t", str(total_dur),
        "-i", "aevalsrc=0.025*sin(2*PI*110*t)+0.018*sin(2*PI*164.81*t)+0.014*sin(2*PI*220*t)+0.010*sin(2*PI*261.63*t):s=48000",
        "-filter_complex",
        f"[0:a]aresample=48000,apad=pad_dur=1.0,volume=1.15[vo];"
        f"[1:a]lowpass=f=420,afade=t=in:st=0:d=1.2,afade=t=out:st={max(0.5, total_dur - 1.5)}:d=1.5[bed];"
        f"[vo][bed]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[out]",
        "-map", "[out]",
        "-ac", "2", "-ar", "48000",
        str(final_wav),
    ]
    subprocess.run(ffmpeg_cmd, check=True)

    # 3. Transcribe clean raw VO with faster-whisper for crisp word-level timestamps
    wmodel = WhisperModel("base", device="cpu", compute_type="int8")
    segments, info = wmodel.transcribe(
        str(raw_wav),
        beam_size=5,
        language="id",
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

    (public_dir / "captions-short35.json").write_text(
        json.dumps(captions, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    fps = 30
    meta = {
        "voDurationSec": round(vo_dur, 2),
        "totalDurationSec": total_dur,
        "durationInFrames": int(round(total_dur * fps)),
        "wordCount": len(captions),
        "language": info.language,
    }
    (public_dir / "short35-meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"SHORT35_AUDIO_READY: {json.dumps(meta)}")


if __name__ == "__main__":
    main()
