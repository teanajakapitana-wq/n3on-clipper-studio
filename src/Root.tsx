import React from "react";
import { Composition } from "remotion";
import { ClipperShort } from "./ClipperShort";
import { Short35 } from "./Short35";
import type { ClipperProps } from "./types";
import type { Short35Props } from "./Short35";

const defaultProps: ClipperProps = {
  title: "Auto-Caption Pipeline",
  badge: "N3ON CLIPPER STUDIO",
  videoFile: "",
  audioFile: "sample.wav",
  captionsFile: "captions.json",
  accentColor: "#38bdf8",
};

const short35Props: Short35Props = {
  audioFile: "short35-audio.wav",
  captionsFile: "captions-short35.json",
  accentColor: "#38bdf8",
  hookTitle: "AUTO SHORT 100% LOKAL",
  badge: "N3ON // AI VIDEO PIPELINE",
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="Short35"
        component={Short35}
        durationInFrames={1213}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={short35Props}
        calculateMetadata={({ props }) => ({
          durationInFrames: props.durationInFrames ?? 1213,
        })}
      />
      <Composition
        id="ClipperShort"
        component={ClipperShort}
        durationInFrames={195}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={defaultProps}
        calculateMetadata={({ props }) => ({
          durationInFrames: props.durationInFrames ?? 195,
        })}
      />
      <Composition
        id="ClipperLandscape"
        component={ClipperShort}
        durationInFrames={195}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={defaultProps}
        calculateMetadata={({ props }) => ({
          durationInFrames: props.durationInFrames ?? 195,
        })}
      />
    </>
  );
};
