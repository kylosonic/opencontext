import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS } from "./theme";

export function LogoMark({
  size = 78,
  progress = 1,
  color = COLORS.accent,
}: {
  size?: number;
  progress?: number;
  color?: string;
}) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.24,
        overflow: "hidden",
        boxShadow: `0 18px 54px ${color}35, inset 0 1px 0 rgba(255,255,255,0.25)`,
        transform: `scale(${interpolate(progress, [0, 1], [0.74, 1])})`,
        opacity: progress,
        flexShrink: 0,
      }}
    >
      <svg viewBox="0 0 32 32" width={size} height={size} fill="none">
        <rect width="32" height="32" rx="7" fill={color} />
        <circle
          cx="12"
          cy="11.5"
          r="3"
          fill="#fff"
          opacity={interpolate(progress, [0, 0.7, 1], [0, 0, 1])}
        />
        <path
          d="M8.5 18.5h15M8.5 23h15M8.5 27.5h10"
          stroke="#fff"
          strokeWidth="2.4"
          strokeLinecap="round"
          pathLength="1"
          strokeDasharray="1"
          strokeDashoffset={1 - progress}
        />
      </svg>
    </div>
  );
}

export function AnimatedLogo({
  size = 78,
  wordmarkSize = 34,
  delay = 0,
}: {
  size?: number;
  wordmarkSize?: number;
  delay?: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = spring({
    frame: frame - delay,
    fps,
    config: { damping: 200, stiffness: 120, mass: 0.7 },
  });
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
      <LogoMark size={size} progress={progress} />
      <div
        style={{
          opacity: interpolate(progress, [0, 1], [0, 1]),
          transform: `translateX(${interpolate(progress, [0, 1], [-18, 0])}px)`,
          fontSize: wordmarkSize,
          fontWeight: 720,
          letterSpacing: "-0.045em",
          color: COLORS.ink,
        }}
      >
        OpenContext
      </div>
    </div>
  );
}
