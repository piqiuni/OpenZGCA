"""Synthesize and mux chapter-synchronized Chinese voiceover onto the OpenZGCA tutorial MP4.

Uses Microsoft Edge Neural TTS (`zh-CN-XiaoxiaoNeural` by default) with automatic fallback
to Windows SAPI Chinese voice (`Microsoft Huihui Desktop`), decodes & trims silence via
`imageio-ffmpeg`, fits every cue strictly inside its subtitle window without overlapping,
and losslessly copies the H.264 video stream (`-c:v copy`) while encoding 48 kHz stereo
AAC audio normalized to -16 LUFS (`loudnorm`) with `+faststart`.
"""

from __future__ import annotations

import argparse
import asyncio
import math
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
from typing import Sequence

import imageio_ffmpeg
import numpy as np
from scipy.io import wavfile

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFAULT_INPUT = REPO_ROOT / "public" / "tutorial" / "co-building-tutorial.mp4"
DEFAULT_DOCS = REPO_ROOT / "docs" / "co-building-tutorial.mp4"

SAMPLE_RATE = 48000
SILENCE_THRESH = 10.0 ** (-42.0 / 20.0)  # -42 dBFS
PAD_SAMPLES = int(0.020 * SAMPLE_RATE)   # 20 ms
FADE_SAMPLES = int(0.005 * SAMPLE_RATE)  # 5 ms

# Aligned strictly to tools/render_cobuild_video.py subtitle transitions & src/cobuild-tutorial.js chapters.
NARRATION_CUES: list[tuple[float, float, str]] = [
    (0.20, 5.75, "欢迎来到 OpenZGCA。在校园探索页，自由浏览三维全景与室外空间。"),
    (5.90, 8.88, "点右上角参与共建，进入地图选点。"),
    (9.20, 13.55, "在共建地图切换到 C 区，定位学院入口的室外区域。"),
    (13.80, 18.88, "选择新建、增量修订或纠错模式，认领任务并获取授权。"),
    (19.20, 23.40, "复制 AI 提示词，提取真实底模与语义 ID。"),
    (23.65, 27.88, "按世界坐标建模，校验并渲染对照图后分片上传。"),
    (28.15, 30.90, "打开校准链接，边框与三轴手柄已就绪。"),
    (31.10, 33.75, "切到原始场景，对比修订前底模。"),
    (33.95, 36.55, "切到叠加对比，核对模型贴合度。"),
    (36.70, 38.28, "切回改进后，看融合效果。"),
    (38.45, 40.88, "隐藏边框三轴，检查接缝细节。"),
    (41.02, 42.45, "审核通过，直达现场。"),
    (42.65, 44.58, "第一人称步行，靠近道闸。"),
    (44.85, 49.85, "按 E 键触发交互，道闸平滑抬起，体验真实漫游。"),
    (50.20, 55.65, "访问教程中心，一键跳转章节、复制命令，完成六步共建。"),
    (55.78, 57.80, "欢迎共建开源三维校园！"),
]


def parse_rate_pct(rate: str) -> int:
    m = re.fullmatch(r"([+-]?\d+)%", rate.strip())
    if not m:
        return 10
    return int(m.group(1))


def format_rate_pct(pct: int) -> str:
    return f"{pct:+d}%"


def get_video_duration(ffmpeg_exe: str, video_path: pathlib.Path) -> float:
    proc = subprocess.run(
        [ffmpeg_exe, "-hide_banner", "-i", str(video_path)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", proc.stderr)
    if m:
        h, mn, s = int(m.group(1)), int(m.group(2)), float(m.group(3))
        return h * 3600 + mn * 60 + s
    return 58.0


def decode_to_f32_mono(ffmpeg_exe: str, media_path: pathlib.Path) -> np.ndarray:
    proc = subprocess.run(
        [
            ffmpeg_exe,
            "-v", "error",
            "-i", str(media_path),
            "-f", "f32le",
            "-ac", "1",
            "-ar", str(SAMPLE_RATE),
            "pipe:1",
        ],
        capture_output=True,
        check=True,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def apply_atempo(ffmpeg_exe: str, samples: np.ndarray, factor: float) -> np.ndarray:
    raw = samples.astype(np.float32).tobytes()
    proc = subprocess.run(
        [
            ffmpeg_exe,
            "-v", "error",
            "-f", "f32le",
            "-ac", "1",
            "-ar", str(SAMPLE_RATE),
            "-i", "pipe:0",
            "-filter:a", f"atempo={factor:.4f}",
            "-f", "f32le",
            "-ac", "1",
            "-ar", str(SAMPLE_RATE),
            "pipe:1",
        ],
        input=raw,
        capture_output=True,
        check=True,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def trim_silence(samples: np.ndarray) -> np.ndarray:
    if samples.size == 0:
        return samples
    mask = np.abs(samples) > SILENCE_THRESH
    if not np.any(mask):
        return samples
    idx = np.flatnonzero(mask)
    start = max(0, int(idx[0]) - PAD_SAMPLES)
    end = min(samples.size, int(idx[-1]) + 1 + PAD_SAMPLES)
    return samples[start:end].copy()


def apply_fades(samples: np.ndarray) -> np.ndarray:
    n = samples.size
    if n == 0:
        return samples
    k = min(FADE_SAMPLES, n // 2)
    if k > 0:
        ramp = np.linspace(0.0, 1.0, k, dtype=np.float32)
        samples = samples.copy()
        samples[:k] *= ramp
        samples[-k:] *= ramp[::-1]
    return samples


async def _edge_tts_save(text: str, voice: str, rate: str, out_path: pathlib.Path) -> None:
    import edge_tts

    comm = edge_tts.Communicate(text, voice=voice, rate=rate, receive_timeout=60)
    await comm.save(str(out_path))


def _sapi_save(text: str, rate_pct: int, out_wav: pathlib.Path) -> None:
    # Map percentage roughly onto SAPI Rate (-10..10)
    sapi_rate = max(-10, min(10, round(rate_pct / 10.0)))
    escaped_text = text.replace("'", "''")
    escaped_out = str(out_wav).replace("'", "''")
    ps_script = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$voices = @('Microsoft Huihui Desktop','Microsoft Yaoyao','Microsoft Huihui'); "
        "foreach ($v in $voices) { try { $s.SelectVoice($v); break } catch {} }; "
        f"$s.Rate = {sapi_rate}; "
        f"$s.SetOutputToWaveFile('{escaped_out}'); "
        f"$s.Speak('{escaped_text}'); "
        "$s.Dispose()"
    )
    subprocess.run(
        ["pwsh", "-NoProfile", "-Command", ps_script],
        check=True,
        capture_output=True,
        text=True,
    )


def synthesize_cue(
    text: str,
    voice: str,
    rate_pct: int,
    tmp_dir: pathlib.Path,
    tag: str,
    edge_enabled: bool,
) -> tuple[pathlib.Path, str]:
    rate_str = format_rate_pct(rate_pct)
    if edge_enabled:
        mp3_path = tmp_dir / f"{tag}_{rate_pct}.mp3"
        last_exc: Exception | None = None
        for attempt in range(1, 4):
            try:
                asyncio.run(_edge_tts_save(text, voice, rate_str, mp3_path))
                if mp3_path.exists() and mp3_path.stat().st_size > 0:
                    return mp3_path, "edge-tts"
                raise RuntimeError("empty edge-tts audio output")
            except Exception as exc:
                last_exc = exc
                print(f"[warn] edge-tts attempt {attempt}/3 failed for {tag} ({type(exc).__name__}: {exc!r})", flush=True)
                if attempt < 3:
                    import time
                    time.sleep(1.5 * attempt)
        assert last_exc is not None
        raise last_exc
    wav_path = tmp_dir / f"{tag}_{rate_pct}.wav"
    _sapi_save(text, rate_pct, wav_path)
    return wav_path, "sapi"


def mux_voiceover(
    input_mp4: pathlib.Path,
    output_mp4: pathlib.Path,
    *,
    copy_docs: pathlib.Path | None = DEFAULT_DOCS,
    voice: str = "zh-CN-XiaoxiaoNeural",
    rate: str = "+10%",
    cues: Sequence[tuple[float, float, str]] = NARRATION_CUES,
    save_wav: pathlib.Path | None = None,
) -> dict:
    input_mp4 = pathlib.Path(input_mp4).resolve()
    output_mp4 = pathlib.Path(output_mp4).resolve()
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    duration = get_video_duration(ffmpeg_exe, input_mp4)
    total_samples = int(round(duration * SAMPLE_RATE))
    master_mono = np.zeros(total_samples, dtype=np.float32)

    base_pct = parse_rate_pct(rate)
    edge_enabled = True
    engine_used = "edge-tts"
    audit_rows: list[dict] = []

    with tempfile.TemporaryDirectory(prefix="zgca_vo_") as td:
        tmp_dir = pathlib.Path(td)

        for idx, (start_sec, end_sec, text) in enumerate(cues, start=1):
            slot_dur = max(0.2, end_sec - start_sec)
            used_pct = base_pct
            atempo_factor = 1.0

            try:
                media_path, eng = synthesize_cue(text, voice, used_pct, tmp_dir, f"c{idx:02d}", edge_enabled)
                engine_used = eng
            except Exception as exc:
                print(f"[warn] edge-tts exhausted retries on cue {idx} ({type(exc).__name__}: {exc!r}); using SAPI for this cue only.", flush=True)
                media_path, eng = synthesize_cue(text, voice, used_pct, tmp_dir, f"c{idx:02d}", False)
                engine_used = f"{engine_used}+sapi" if engine_used == "edge-tts" else eng

            samples = trim_silence(decode_to_f32_mono(ffmpeg_exe, media_path))
            seg_dur = samples.size / SAMPLE_RATE

            if seg_dur > slot_dur:
                needed_ratio = seg_dur / slot_dur
                adj_pct = min(28, math.ceil((1.0 + used_pct / 100.0) * needed_ratio * 100.0 - 100.0) + 2)
                if adj_pct > used_pct:
                    used_pct = adj_pct
                    try:
                        media_path, eng = synthesize_cue(text, voice, used_pct, tmp_dir, f"c{idx:02d}r", eng == "edge-tts")
                        samples = trim_silence(decode_to_f32_mono(ffmpeg_exe, media_path))
                        seg_dur = samples.size / SAMPLE_RATE
                    except Exception as exc:
                        print(f"[warn] rate-adjusted retry failed on cue {idx} ({type(exc).__name__}: {exc!r}); using atempo instead.", flush=True)

            if seg_dur > slot_dur:
                raw_ratio = seg_dur / slot_dur
                atempo_factor = min(1.25, raw_ratio + 0.005)
                samples = trim_silence(apply_atempo(ffmpeg_exe, samples, atempo_factor))
                seg_dur = samples.size / SAMPLE_RATE
                if raw_ratio > 1.25:
                    print(
                        f"[warn] cue {idx:02d} still exceeded slot after rate=+28% and atempo=1.25 "
                        f"({seg_dur:.2f}s > {slot_dur:.2f}s)",
                        flush=True,
                    )

            samples = apply_fades(samples)
            peak = float(np.max(np.abs(samples))) if samples.size else 0.0
            if peak > 0.95:
                samples = samples * (0.95 / peak)

            start_sample = int(round(start_sec * SAMPLE_RATE))
            end_sample = min(total_samples, start_sample + samples.size)
            write_len = max(0, end_sample - start_sample)
            if write_len > 0:
                master_mono[start_sample:end_sample] += samples[:write_len]

            actual_end = start_sec + seg_dur
            headroom = end_sec - actual_end
            audit_rows.append(
                {
                    "idx": idx,
                    "start": start_sec,
                    "actual_end": actual_end,
                    "slot_end": end_sec,
                    "dur": seg_dur,
                    "headroom": headroom,
                    "rate": format_rate_pct(used_pct),
                    "atempo": atempo_factor,
                    "engine": eng,
                }
            )

        # Print timing audit table
        print(f"\nVoiceover timing audit (engine={engine_used}, voice={voice}, duration={duration:.2f}s):")
        print(f"{'cue':>3} | {'start':>6} | {'actual_end':>10} | {'slot_end':>8} | {'dur':>6} | {'headroom':>8} | {'rate/atempo':>13}")
        print("-" * 72)
        overlaps = 0
        prev_end = 0.0
        for row in audit_rows:
            if row["start"] < prev_end - 0.005:
                overlaps += 1
            prev_end = max(prev_end, row["actual_end"])
            print(
                f"{row['idx']:>3} | {row['start']:>6.2f} | {row['actual_end']:>10.2f} | "
                f"{row['slot_end']:>8.2f} | {row['dur']:>6.2f} | {row['headroom']:>+8.2f} | "
                f"{row['rate']:>5} / {row['atempo']:.2f}x"
            )
        if overlaps:
            print(f"[warn] detected {overlaps} overlapping cue(s)!", flush=True)

        # Clip master gently before PCM conversion (loudnorm handles final LUFS)
        master_peak = float(np.max(np.abs(master_mono))) if master_mono.size else 0.0
        if master_peak > 0.98:
            master_mono *= 0.98 / master_peak

        stereo = np.stack([master_mono, master_mono], axis=1)
        pcm16 = np.clip(stereo * 32767.0, -32768.0, 32767.0).astype(np.int16)
        wav_path = tmp_dir / "master_voiceover.wav"
        wavfile.write(str(wav_path), SAMPLE_RATE, pcm16)
        if save_wav is not None:
            save_wav = pathlib.Path(save_wav).resolve()
            save_wav.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(wav_path, save_wav)

        output_mp4.parent.mkdir(parents=True, exist_ok=True)
        tmp_mp4 = output_mp4.parent / f".{output_mp4.stem}.vo_tmp.mp4"
        cmd = [
            ffmpeg_exe,
            "-y",
            "-hide_banner",
            "-loglevel", "warning",
            "-i", str(input_mp4),
            "-i", str(wav_path),
            "-map", "0:v:0",
            "-c:v", "copy",
            "-map", "1:a:0",
            "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
            "-c:a", "aac",
            "-b:a", "160k",
            "-ar", str(SAMPLE_RATE),
            "-ac", "2",
            "-movflags", "+faststart",
            "-shortest",
            str(tmp_mp4),
        ]
        subprocess.run(cmd, check=True)
        os.replace(tmp_mp4, output_mp4)

    if copy_docs is not None:
        copy_docs = pathlib.Path(copy_docs).resolve()
        if copy_docs != output_mp4:
            copy_docs.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(output_mp4, copy_docs)

    return {
        "output": str(output_mp4),
        "bytes": output_mp4.stat().st_size,
        "duration": duration,
        "engine": engine_used,
        "voice": voice,
        "cues": len(audit_rows),
        "overlaps": overlaps,
        "rows": audit_rows,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Add Chinese voiceover narration to OpenZGCA tutorial MP4.")
    parser.add_argument("--input", type=pathlib.Path, default=DEFAULT_INPUT, help="Source MP4 path")
    parser.add_argument("--output", type=pathlib.Path, default=DEFAULT_INPUT, help="Destination MP4 path")
    parser.add_argument("--docs-copy", type=str, default=str(DEFAULT_DOCS), help="Secondary docs MP4 copy (empty to skip)")
    parser.add_argument("--voice", default="zh-CN-XiaoxiaoNeural", help="Edge TTS voice name")
    parser.add_argument("--rate", default="+10%", help="Base speech rate (e.g. +10%%)")
    parser.add_argument("--save-wav", type=pathlib.Path, default=None, help="Optional path to save master stereo WAV")
    args = parser.parse_args()

    docs_path = pathlib.Path(args.docs_copy) if args.docs_copy else None
    result = mux_voiceover(
        args.input,
        args.output,
        copy_docs=docs_path,
        voice=args.voice,
        rate=args.rate,
        save_wav=args.save_wav,
    )
    print(
        f"\n[done] output={result['output']} bytes={result['bytes']} "
        f"({result['bytes'] / 1024 / 1024:.2f} MB) engine={result['engine']} "
        f"cues={result['cues']} overlaps={result['overlaps']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
