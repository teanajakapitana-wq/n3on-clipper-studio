export type Caption = {
  text: string;
  startMs: number;
  endMs: number;
  timestampMs: number | null;
  confidence: number | null;
};

export type ClipperProps = {
  title: string;
  badge: string;
  videoFile: string;
  audioFile: string;
  captionsFile: string;
  accentColor: string;
  durationInFrames?: number;
};
