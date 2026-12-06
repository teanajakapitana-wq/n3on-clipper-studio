import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AbsoluteFill,
  Audio,
  OffthreadVideo,
  continueRender,
  delayRender,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { Caption, ClipperProps } from "./types";

type CaptionPage = {
  startMs: number;
  endMs: number;
  words: Caption[];
};

const groupIntoPages = (captions: Caption[], wordsPerPage: number): CaptionPage[] => {
  const pages: CaptionPage[] = [];
  for (let i = 0; i < captions.length; i += wordsPerPage) {
    const chunk = captions.slice(i, i + wordsPerPage);
    if (chunk.length === 0) continue;
    pages.push({
      startMs: chunk[0].startMs,
      endMs: chunk[chunk.length - 1].endMs,
      words: chunk,
    });
  }
  return pages;
};

export const ClipperShort: React.FC<ClipperProps> = ({
  title,
  badge,
  videoFile,
  audioFile,
  captionsFile,
  accentColor,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const isVertical = height > width;
  const nowMs = (frame / fps) * 1000;
  const hasVideo = Boolean(videoFile && videoFile.trim().length > 0);

  const [captions, setCaptions] = useState<Caption[] | null>(null);
  const [handle] = useState(() => delayRender("Loading captions.json"));

  const fetchCaptions = useCallback(async () => {
    try {
      const response = await fetch(staticFile(captionsFile));
      const data = (await response.json()) as Caption[];
      setCaptions(data);
      continueRender(handle);
    } catch (err) {
      console.error("Failed to load captions:", err);
      setCaptions([]);
      continueRender(handle);
    }
  }, [captionsFile, handle]);

  useEffect(() => {
    void fetchCaptions();
  }, [fetchCaptions]);

  const pages = useMemo(() => groupIntoPages(captions ?? [], isVertical ? 4 : 6), [captions, isVertical]);

  const activePage = useMemo(() => {
    if (pages.length === 0) return null;
    const match = pages.find((p, idx) => {
      const nextStart = idx + 1 < pages.length ? pages[idx + 1].startMs : Infinity;
      return nowMs >= p.startMs && nowMs < nextStart;
    });
    return match ?? pages[0];
  }, [pages, nowMs]);

  const introSpring = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 140 },
  });

  const progressPct = interpolate(frame, [0, durationInFrames - 1], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const barCount = isVertical ? 24 : 36;
  const bars = Array.from({ length: barCount }, (_, i) => {
    const wave = Math.abs(Math.sin(frame * 0.18 + i * 0.55) * Math.cos(frame * 0.07 - i * 0.25));
    const isSpeaking = activePage ? nowMs >= activePage.startMs && nowMs <= activePage.endMs + 250 : false;
    return isSpeaking ? 16 + wave * 96 : 12 + wave * 20;
  });

  return (
    <AbsoluteFill
      style={{
        background: "radial-gradient(circle at 50% 25%, #16223d 0%, #090d16 58%, #04060b 100%)",
        color: "#f8fafc",
        fontFamily: "Inter, Segoe UI, system-ui, sans-serif",
      }}
    >
      {hasVideo ? (
        <>
          <OffthreadVideo
            src={staticFile(videoFile)}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(4,6,11,0.65) 0%, rgba(4,6,11,0.2) 38%, rgba(4,6,11,0.82) 100%)",
            }}
          />
        </>
      ) : (
        <Audio src={staticFile(audioFile)} />
      )}

      <AbsoluteFill
        style={{
          padding: isVertical ? "110px 64px" : "72px 110px",
          justifyContent: "space-between",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 18,
            transform: `translateY(${interpolate(introSpring, [0, 1], [-28, 0])}px)`,
            opacity: introSpring,
          }}
        >
          <div
            style={{
              padding: "10px 24px",
              borderRadius: 999,
              border: `2px solid ${accentColor}`,
              backgroundColor: "rgba(56, 189, 248, 0.16)",
              color: accentColor,
              fontSize: isVertical ? 26 : 22,
              fontWeight: 800,
              letterSpacing: 3,
            }}
          >
            {badge}
          </div>
          <div
            style={{
              fontSize: isVertical ? 54 : 48,
              fontWeight: 900,
              letterSpacing: -1,
              textAlign: "center",
              lineHeight: 1.1,
              textShadow: "0 4px 24px rgba(0,0,0,0.65)",
            }}
          >
            {title}
          </div>
        </div>

        {/* Animated Caption Stage */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            alignItems: "center",
            gap: isVertical ? "14px 18px" : "12px 16px",
            padding: isVertical ? "48px 32px" : "36px 48px",
            borderRadius: 32,
            backgroundColor: hasVideo ? "rgba(9, 13, 22, 0.62)" : "rgba(15, 23, 42, 0.72)",
            border: "1px solid rgba(148, 163, 184, 0.24)",
            minHeight: isVertical ? 320 : 220,
          }}
        >
          {activePage?.words.map((word, idx) => {
            const isActive = nowMs >= word.startMs && nowMs <= word.endMs;
            const isPast = nowMs > word.endMs;
            const wordStartFrame = Math.floor((word.startMs / 1000) * fps);
            const pop = isActive
              ? spring({
                  frame: Math.max(0, frame - wordStartFrame),
                  fps,
                  config: { damping: 12, stiffness: 260 },
                })
              : 0;

            return (
              <span
                key={`${word.startMs}-${idx}`}
                style={{
                  display: "inline-block",
                  padding: isActive ? "6px 18px" : "6px 8px",
                  borderRadius: 16,
                  backgroundColor: isActive ? accentColor : "transparent",
                  color: isActive ? "#04060b" : isPast ? "#f8fafc" : "#94a3b8",
                  fontSize: isVertical ? 76 : 68,
                  fontWeight: 900,
                  lineHeight: 1.15,
                  transform: `scale(${1 + pop * 0.1})`,
                  boxShadow: isActive ? `0 0 36px ${accentColor}88` : "none",
                }}
              >
                {word.text.trim()}
              </span>
            );
          })}
        </div>

        {/* Footer Visualizer + Progress Bar */}
        <div style={{ display: "flex", flexDirection: "column", gap: 28, alignItems: "center" }}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
              gap: 10,
              height: 120,
              width: "100%",
            }}
          >
            {bars.map((h, i) => (
              <div
                key={i}
                style={{
                  width: isVertical ? 14 : 18,
                  height: h,
                  borderRadius: 999,
                  background: `linear-gradient(180deg, ${accentColor} 0%, #6366f1 100%)`,
                  opacity: 0.9,
                }}
              />
            ))}
          </div>

          <div
            style={{
              width: "100%",
              height: 10,
              borderRadius: 999,
              backgroundColor: "rgba(148, 163, 184, 0.25)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${progressPct}%`,
                height: "100%",
                backgroundColor: accentColor,
                borderRadius: 999,
              }}
            />
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
