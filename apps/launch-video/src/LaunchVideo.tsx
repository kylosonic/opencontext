import {
  AbsoluteFill,
  Audio,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { Backdrop } from "./Backdrop";
import { Agent } from "./scenes/Agent";
import { Evidence } from "./scenes/Evidence";
import { Finale } from "./scenes/Finale";
import { Introduction } from "./scenes/Introduction";
import { Pipeline } from "./scenes/Pipeline";
import { Platform } from "./scenes/Platform";
import { Problem } from "./scenes/Problem";
import { Results } from "./scenes/Results";
import { Upload } from "./scenes/Upload";
import { CLAMP, COLORS } from "./theme";

const SCENE_BOUNDARIES = [150, 330, 540, 780, 1020, 1230, 1440, 1620];

function TransitionFlash() {
  const frame = useCurrentFrame();
  const transition = SCENE_BOUNDARIES.reduce(
    (best, boundary) => {
      const intensity = interpolate(
        frame,
        [boundary - 12, boundary, boundary + 12],
        [0, 1, 0],
        CLAMP,
      );
      return intensity > best.intensity ? { boundary, intensity } : best;
    },
    { boundary: SCENE_BOUNDARIES[0], intensity: 0 },
  );

  if (transition.intensity <= 0) {
    return null;
  }

  const sweep = interpolate(
    frame,
    [transition.boundary - 12, transition.boundary + 12],
    [-960, 2880],
    CLAMP,
  );

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          opacity: transition.intensity * 0.32,
          background: `radial-gradient(circle at 50% 48%, ${COLORS.accent}30, transparent 48%)`,
        }}
      />
      <div
        style={{
          position: "absolute",
          top: -80,
          bottom: -80,
          left: sweep - 430,
          width: 860,
          opacity: transition.intensity * 0.82,
          transform: "skewX(-13deg)",
          background:
            "linear-gradient(90deg, transparent, rgba(123,147,255,0.08) 26%, rgba(123,147,255,0.72) 49%, rgba(255,255,255,0.34) 50%, rgba(123,147,255,0.08) 74%, transparent)",
          filter: "blur(1px)",
          mixBlendMode: "screen",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: sweep,
          width: 2,
          opacity: transition.intensity,
          background: COLORS.white,
          boxShadow: `0 0 26px ${COLORS.accent}, 0 0 70px ${COLORS.accent}80`,
          mixBlendMode: "screen",
        }}
      />
    </AbsoluteFill>
  );
}

export function LaunchVideo() {
  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bg }}>
      <Backdrop />
      <Audio src={staticFile("launch-score.mp3")} volume={1} />
      <Sequence from={0} durationInFrames={150} name="Introduction">
        <Introduction duration={150} />
      </Sequence>
      <Sequence from={150} durationInFrames={180} name="The visual gap">
        <Problem duration={180} />
      </Sequence>
      <Sequence from={330} durationInFrames={210} name="Analyze media">
        <Upload duration={210} />
      </Sequence>
      <Sequence from={540} durationInFrames={240} name="Pipeline">
        <Pipeline duration={240} />
      </Sequence>
      <Sequence from={780} durationInFrames={240} name="Results">
        <Results duration={240} />
      </Sequence>
      <Sequence from={1020} durationInFrames={210} name="Evidence">
        <Evidence duration={210} />
      </Sequence>
      <Sequence from={1230} durationInFrames={210} name="Agent handoff">
        <Agent duration={210} />
      </Sequence>
      <Sequence from={1440} durationInFrames={180} name="Platform">
        <Platform duration={180} />
      </Sequence>
      <Sequence from={1620} durationInFrames={240} name="Finale">
        <Finale duration={240} />
      </Sequence>
      <TransitionFlash />
    </AbsoluteFill>
  );
}
