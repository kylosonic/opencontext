import type { CSSProperties, ReactNode } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { CLAMP, COLORS, FONT_MONO, FONT_SANS } from "./theme";

export function easeInOut(frame: number, start: number, end: number): number {
  return interpolate(frame, [start, end], [0, 1], {
    ...CLAMP,
    easing: Easing.inOut(Easing.cubic),
  });
}

export function reveal(frame: number, delay = 0, duration = 12): number {
  return interpolate(frame, [delay, delay + duration], [0, 1], {
    ...CLAMP,
    easing: Easing.out(Easing.cubic),
  });
}

export const SCENE_FADE_FRAMES = 4;

export function sceneOpacity(frame: number, duration: number): number {
  return Math.min(
    interpolate(frame, [0, SCENE_FADE_FRAMES], [0, 1], CLAMP),
    interpolate(
      frame,
      [duration - SCENE_FADE_FRAMES, duration],
      [1, 0],
      CLAMP,
    ),
  );
}

export function SceneShell({
  children,
  duration,
  style,
}: {
  children: ReactNode;
  duration: number;
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const opacity = sceneOpacity(frame, duration);
  const scale = interpolate(frame, [0, duration], [1.018, 1], CLAMP);
  return (
    <AbsoluteFill
      style={{
        opacity,
        transform: `scale(${scale})`,
        fontFamily: FONT_SANS,
        color: COLORS.ink,
        ...style,
      }}
    >
      {children}
    </AbsoluteFill>
  );
}

export function Kicker({
  children,
  color = COLORS.accent,
  style,
}: {
  children: ReactNode;
  color?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 12,
        color,
        fontFamily: FONT_MONO,
        fontSize: 17,
        fontWeight: 600,
        letterSpacing: "0.15em",
        textTransform: "uppercase",
        ...style,
      }}
    >
      <span
        style={{
          display: "inline-block",
          width: 34,
          height: 2,
          backgroundColor: color,
          boxShadow: `0 0 18px ${color}80`,
        }}
      />
      {children}
    </div>
  );
}

export function WordReveal({
  children,
  delay = 0,
  stagger = 4,
  style,
}: {
  children: string;
  delay?: number;
  stagger?: number;
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <span style={{ display: "inline", ...style }}>
      {children.split(" ").map((word, index) => {
        const progress = spring({
          frame: frame - delay - index * stagger,
          fps,
          config: { damping: 200, stiffness: 120, mass: 0.7 },
        });
        return (
          <span
            key={`${word}-${index}`}
            style={{
              display: "inline-block",
              opacity: progress,
              transform: `translateY(${interpolate(progress, [0, 1], [28, 0])}px)`,
              marginRight: "0.24em",
            }}
          >
            {word}
          </span>
        );
      })}
    </span>
  );
}

export function FadeIn({
  children,
  delay = 0,
  duration = 18,
  y = 20,
  style,
}: {
  children: ReactNode;
  delay?: number;
  duration?: number;
  y?: number;
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const progress = reveal(frame, delay, duration);
  return (
    <div
      style={{
        opacity: progress,
        transform: `translateY(${interpolate(progress, [0, 1], [y, 0])}px)`,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function Dot({ color = COLORS.green }: { color?: string }) {
  return (
    <span
      style={{
        width: 9,
        height: 9,
        borderRadius: 999,
        backgroundColor: color,
        boxShadow: `0 0 14px ${color}`,
      }}
    />
  );
}

export function GlassPanel({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div
      style={{
        background:
          "linear-gradient(145deg, rgba(24,28,39,0.96), rgba(12,14,20,0.96))",
        border: `1px solid ${COLORS.line}`,
        borderRadius: 26,
        boxShadow:
          "0 34px 90px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.04)",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function Icon({
  name,
  size = 34,
  color = COLORS.accent,
}: {
  name: "video" | "audio" | "image" | "pdf" | "spark" | "eye" | "lock" | "check";
  size?: number;
  color?: string;
}) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 32 32",
    fill: "none",
    stroke: color,
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (name === "video") {
    return (
      <svg {...common}>
        <rect x="4" y="7" width="18" height="18" rx="4" />
        <path d="m22 12 6-3v14l-6-3" />
      </svg>
    );
  }
  if (name === "audio") {
    return (
      <svg {...common}>
        <path d="M5 16v0M9 11v10M13 7v18M17 10v12M21 13v6M25 15v2M29 14v4" />
      </svg>
    );
  }
  if (name === "image") {
    return (
      <svg {...common}>
        <rect x="4" y="5" width="24" height="22" rx="4" />
        <circle cx="11" cy="12" r="2.5" />
        <path d="m7 23 6-6 4 4 3-3 5 5" />
      </svg>
    );
  }
  if (name === "pdf") {
    return (
      <svg {...common}>
        <path d="M9 3h10l6 6v20H9z" />
        <path d="M19 3v7h6M13 18h8M13 22h8" />
      </svg>
    );
  }
  if (name === "spark") {
    return (
      <svg {...common}>
        <path d="M16 3c.8 7.5 4.7 11.4 12 12-7.3.8-11.2 4.7-12 12-.8-7.3-4.7-11.2-12-12 7.3-.6 11.2-4.5 12-12Z" />
        <path d="M25 3v4M27 5h-4" />
      </svg>
    );
  }
  if (name === "eye") {
    return (
      <svg {...common}>
        <path d="M3 16s4.8-8 13-8 13 8 13 8-4.8 8-13 8S3 16 3 16Z" />
        <circle cx="16" cy="16" r="4" />
      </svg>
    );
  }
  if (name === "lock") {
    return (
      <svg {...common}>
        <rect x="6" y="14" width="20" height="15" rx="4" />
        <path d="M11 14V9a5 5 0 0 1 10 0v5M16 20v4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="m6 16 7 7L26 9" />
    </svg>
  );
}
