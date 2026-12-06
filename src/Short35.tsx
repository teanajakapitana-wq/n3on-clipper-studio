import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  continueRender,
  delayRender,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { Caption } from "./types";

export type Short35Props = {
  audioFile: string;
  captionsFile: string;
  accentColor: string;
  hookTitle?: string;
  badge?: string;
  bgImage?: string;
  keyPoints?: string[];
  durationInFrames?: number;
};

type CaptionPage = {
  startMs: number;
  endMs: number;
  words: Caption[];
};

const groupPages = (captions: Caption[], perPage = 4): CaptionPage[] => {
  const out: CaptionPage[] = [];
  for (let i = 0; i < captions.length; i += perPage) {
    const chunk = captions.slice(i, i + perPage);
    if (chunk.length > 0) {
      out.push({
        startMs: chunk[0].startMs,
        endMs: chunk[chunk.length - 1].endMs,
        words: chunk,
      });
    }
  }
  return out;
};

const SCENE_STARTS = [0, 0.18, 0.42, 0.66, 0.86];

const getSceneIndex = (p: number): number => {
  if (p < 0.18) return 0;
  if (p < 0.42) return 1;
  if (p < 0.66) return 2;
  if (p < 0.86) return 3;
  return 4;
};

export const Short35: React.FC<Short35Props> = ({
  audioFile,
  captionsFile,
  accentColor,
  hookTitle = "AUTO SHORT 100% LOKAL",
  badge = "N3ON // AI VIDEO PIPELINE",
  bgImage = "",
  keyPoints = [
    "Tentukan satu fokus utama biar eksekusi makin tajam.",
    "Bangun sistem harian yang simpel dan konsisten.",
    "Evaluasi hasil tiap minggu dan pangkas hambatan.",
  ],
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const progress = frame / Math.max(1, durationInFrames - 1);
  const nowMs = (frame / fps) * 1000;
  const sceneIdx = getSceneIndex(progress);
  const sceneStartFrame = Math.floor(SCENE_STARTS[sceneIdx] * durationInFrames);
  const localFrame = Math.max(0, frame - sceneStartFrame);

  const [captions, setCaptions] = useState<Caption[] | null>(null);
  const [handle] = useState(() => delayRender("Loading captions.json"));

  const loadCaptions = useCallback(async () => {
    try {
      const res = await fetch(staticFile(captionsFile));
      const data = (await res.json()) as Caption[];
      setCaptions(data);
    } catch (e) {
      console.error(e);
      setCaptions([]);
    } finally {
      continueRender(handle);
    }
  }, [captionsFile, handle]);

  useEffect(() => {
    void loadCaptions();
  }, [loadCaptions]);

  const pages = useMemo(() => groupPages(captions ?? [], 4), [captions]);
  const activePage = useMemo(() => {
    if (pages.length === 0) return null;
    return (
      pages.find((p, i) => {
        const next = i + 1 < pages.length ? pages[i + 1].startMs : Infinity;
        return nowMs >= p.startMs && nowMs < next;
      }) ?? pages[0]
    );
  }, [pages, nowMs]);

  const enter = spring({
    frame: localFrame,
    fps,
    config: { damping: 14, stiffness: 170 },
  });

  const pulse = 0.5 + 0.5 * Math.sin(frame * 0.14);

  const bgColors = [
    "radial-gradient(circle at 50% 22%, #2a1138 0%, #090d16 55%, #04060b 100%)",
    "radial-gradient(circle at 50% 28%, #0e2a47 0%, #090d16 55%, #04060b 100%)",
    "radial-gradient(circle at 50% 28%, #0d2b2b 0%, #090d16 55%, #04060b 100%)",
    "radial-gradient(circle at 50% 28%, #1e1b4b 0%, #090d16 55%, #04060b 100%)",
    "radial-gradient(circle at 50% 30%, #0c334a 0%, #090d16 55%, #04060b 100%)",
  ];

  const bars = Array.from({ length: 28 }, (_, i) => {
    const wave = Math.abs(Math.sin(frame * 0.22 + i * 0.45) * Math.cos(frame * 0.09 - i * 0.3));
    return 14 + wave * 64;
  });

  const hasBgImage = Boolean(bgImage && bgImage.trim().length > 0);
  const bgScale = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [1.0, 1.14], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const safePoints = [
    keyPoints[0] || hookTitle,
    keyPoints[1] || keyPoints[0] || hookTitle,
    keyPoints[2] || keyPoints[1] || keyPoints[0] || hookTitle,
  ];
  const pointColors = [accentColor, "#a78bfa", "#34d399"];

  return (
    <AbsoluteFill
      style={{
        background: bgColors[sceneIdx],
        color: "#f8fafc",
        fontFamily: "Inter, Segoe UI, system-ui, sans-serif",
      }}
    >
      <Audio src={staticFile(audioFile)} />

      {hasBgImage && (
        <>
          <AbsoluteFill style={{ overflow: "hidden" }}>
            <Img
              src={staticFile(bgImage)}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                transform: `scale(${bgScale})`,
              }}
            />
          </AbsoluteFill>
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(4,6,11,0.68) 0%, rgba(4,6,11,0.45) 45%, rgba(4,6,11,0.88) 100%)",
            }}
          />
        </>
      )}

      <AbsoluteFill
        style={{
          padding: "76px 56px 72px",
          justifyContent: "space-between",
        }}
      >
        {/* Top HUD */}
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div
            style={{
              width: "100%",
              height: 8,
              borderRadius: 999,
              backgroundColor: "rgba(148,163,184,0.22)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${progress * 100}%`,
                height: "100%",
                background: `linear-gradient(90deg, ${accentColor}, #818cf8)`,
                borderRadius: 999,
              }}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div
              style={{
                padding: "10px 22px",
                borderRadius: 999,
                border: `2px solid ${accentColor}`,
                backgroundColor: "rgba(56,189,248,0.14)",
                color: accentColor,
                fontSize: 22,
                fontWeight: 800,
                letterSpacing: 2.5,
              }}
            >
              {badge}
            </div>
            <div style={{ fontSize: 24, fontWeight: 700, color: "#cbd5e1", fontVariantNumeric: "tabular-nums" }}>
              0{sceneIdx + 1} / 05
            </div>
          </div>
        </div>

        {/* Dynamic Center Stage (100% synced to user topic & script) */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            margin: "24px 0",
            opacity: enter,
            transform: `translateY(${interpolate(enter, [0, 1], [32, 0])}px)`,
          }}
        >
          {sceneIdx === 0 && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 28, textAlign: "center" }}>
              <div
                style={{
                  width: 110,
                  height: 6,
                  borderRadius: 99,
                  backgroundColor: accentColor,
                  boxShadow: `0 0 24px ${accentColor}`,
                }}
              />
              <div
                style={{
                  fontSize: 84,
                  fontWeight: 950,
                  lineHeight: 1.06,
                  letterSpacing: -2.5,
                  textShadow: `0 6px 32px rgba(0,0,0,0.85), 0 0 ${20 + pulse * 18}px ${accentColor}66`,
                }}
              >
                {hookTitle}
              </div>
            </div>
          )}

          {sceneIdx >= 1 && sceneIdx <= 3 && (
            <div
              style={{
                width: "100%",
                padding: "46px 40px",
                borderRadius: 34,
                backgroundColor: "rgba(9, 13, 22, 0.72)",
                border: `2px solid ${pointColors[sceneIdx - 1]}88`,
                boxShadow: `0 24px 60px rgba(0,0,0,0.55)`,
                display: "flex",
                flexDirection: "column",
                gap: 24,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
                <div
                  style={{
                    width: 68,
                    height: 68,
                    borderRadius: 18,
                    backgroundColor: `${pointColors[sceneIdx - 1]}22`,
                    border: `2px solid ${pointColors[sceneIdx - 1]}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 32,
                    fontWeight: 900,
                    color: pointColors[sceneIdx - 1],
                  }}
                >
                  0{sceneIdx}
                </div>
                <div
                  style={{
                    fontSize: 26,
                    fontWeight: 800,
                    letterSpacing: 2.5,
                    color: pointColors[sceneIdx - 1],
                  }}
                >
                  POIN KUNCI #{sceneIdx}
                </div>
              </div>
              <div
                style={{
                  fontSize: 44,
                  fontWeight: 800,
                  lineHeight: 1.28,
                  color: "#f8fafc",
                  textShadow: "0 2px 14px rgba(0,0,0,0.6)",
                }}
              >
                {safePoints[sceneIdx - 1]}
              </div>
            </div>
          )}

          {sceneIdx === 4 && (
            <div
              style={{
                width: "100%",
                padding: "52px 40px",
                borderRadius: 36,
                backgroundColor: "rgba(9, 13, 22, 0.80)",
                border: `3px solid ${accentColor}`,
                boxShadow: `0 0 ${28 + pulse * 26}px ${accentColor}55`,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 24,
                textAlign: "center",
              }}
            >
              <div style={{ fontSize: 66, fontWeight: 950, lineHeight: 1.08 }}>
                SIMPAN &amp; PRAKTIK
                <br />
                <span style={{ color: accentColor }}>HARI INI</span>
              </div>
              <div style={{ fontSize: 28, color: "#cbd5e1", fontWeight: 600 }}>
                {hookTitle}
              </div>
            </div>
          )}
        </div>

        {/* Persistent Lower-Third Typo-Free Word-by-Word Captions */}
        <div style={{ display: "flex", flexDirection: "column", gap: 26, alignItems: "center" }}>
          <div
            style={{
              width: "100%",
              minHeight: 220,
              padding: "28px 26px",
              borderRadius: 28,
              backgroundColor: "rgba(4,6,11,0.78)",
              border: "1px solid rgba(148,163,184,0.22)",
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "center",
              alignItems: "center",
              gap: "10px 14px",
            }}
          >
            {activePage?.words.map((w, idx) => {
              const isActive = nowMs >= w.startMs && nowMs <= w.endMs;
              const isPast = nowMs > w.endMs;
              const wStart = Math.floor((w.startMs / 1000) * fps);
              const pop = isActive
                ? spring({ frame: Math.max(0, frame - wStart), fps, config: { damping: 12, stiffness: 260 } })
                : 0;
              return (
                <span
                  key={`${w.startMs}-${idx}`}
                  style={{
                    display: "inline-block",
                    padding: isActive ? "6px 18px" : "6px 8px",
                    borderRadius: 16,
                    backgroundColor: isActive ? accentColor : "transparent",
                    color: isActive ? "#04060b" : isPast ? "#f8fafc" : "#94a3b8",
                    fontSize: 62,
                    fontWeight: 900,
                    lineHeight: 1.15,
                    transform: `scale(${1 + pop * 0.1})`,
                    boxShadow: isActive ? `0 0 28px ${accentColor}88` : "none",
                  }}
                >
                  {w.text.trim()}
                </span>
              );
            })}
          </div>

          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 9, height: 80 }}>
            {bars.map((h, i) => (
              <div
                key={i}
                style={{
                  width: 12,
                  height: h,
                  borderRadius: 999,
                  background: `linear-gradient(180deg, ${accentColor} 0%, #6366f1 100%)`,
                  opacity: 0.85,
                }}
              />
            ))}
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
