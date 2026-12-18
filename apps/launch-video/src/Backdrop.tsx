import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { CLAMP, COLORS } from "./theme";

const PARTICLES = [
  [120, 160, 3, 0.18],
  [330, 790, 2, 0.13],
  [560, 210, 2, 0.2],
  [760, 850, 3, 0.15],
  [1020, 140, 2, 0.13],
  [1210, 710, 4, 0.12],
  [1450, 240, 2, 0.18],
  [1710, 760, 3, 0.14],
  [1840, 360, 2, 0.12],
] as const;

export function Backdrop() {
  const frame = useCurrentFrame();
  const drift = Math.sin(frame / 95) * 36;
  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bg, overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "radial-gradient(circle at 17% 18%, rgba(70,101,242,0.22), transparent 30%), radial-gradient(circle at 84% 72%, rgba(102,217,239,0.08), transparent 30%), linear-gradient(160deg, #08090D 0%, #07080C 55%, #0A0B11 100%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          width: 760,
          height: 760,
          left: 1080 + drift,
          top: -470,
          borderRadius: "50%",
          background:
            "radial-gradient(circle, rgba(123,147,255,0.12), rgba(123,147,255,0.02) 50%, transparent 70%)",
          filter: "blur(16px)",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          opacity: 0.24,
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.045) 1px, transparent 1px)",
          backgroundSize: "72px 72px",
          maskImage:
            "radial-gradient(ellipse 72% 70% at 50% 48%, black 20%, transparent 78%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 110,
          width: 1,
          backgroundColor: "rgba(255,255,255,0.055)",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          right: 110,
          width: 1,
          backgroundColor: "rgba(255,255,255,0.055)",
        }}
      />
      {PARTICLES.map(([x, y, size, opacity], index) => (
        <div
          key={`${x}-${y}`}
          style={{
            position: "absolute",
            left: x,
            top: y + Math.sin(frame / (38 + index * 4) + index) * 16,
            width: size,
            height: size,
            borderRadius: 999,
            backgroundColor: index % 3 === 0 ? COLORS.accent : COLORS.ink,
            opacity: interpolate(
              Math.sin(frame / 30 + index),
              [-1, 1],
              [opacity * 0.4, opacity],
              CLAMP,
            ),
            boxShadow: `0 0 12px ${index % 3 === 0 ? COLORS.accent : COLORS.ink}`,
          }}
        />
      ))}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          width: 1380,
          height: 760,
          transform: "translate(-50%, -50%)",
          border: "1px solid rgba(255,255,255,0.018)",
          borderRadius: 80,
          boxShadow: "0 0 140px rgba(70,101,242,0.055) inset",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(90deg, rgba(255,255,255,0.015) 0, transparent 12%, transparent 88%, rgba(255,255,255,0.015) 100%)",
          pointerEvents: "none",
        }}
      />
    </AbsoluteFill>
  );
}
