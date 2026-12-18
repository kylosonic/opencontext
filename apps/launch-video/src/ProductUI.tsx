import type { CSSProperties, ReactNode } from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { CLAMP, COLORS, FONT_MONO, FONT_SANS } from "./theme";
import { Icon } from "./lib";

export function BrowserChrome({
  title,
  children,
  style,
  light = false,
}: {
  title: string;
  children: ReactNode;
  style?: CSSProperties;
  light?: boolean;
}) {
  const background = light ? COLORS.panelLight : COLORS.panel;
  const ink = light ? COLORS.darkInk : COLORS.ink;
  const line = light ? "rgba(18,21,30,0.10)" : COLORS.line;
  return (
    <div
      style={{
        background,
        border: `1px solid ${light ? "rgba(18,21,30,0.14)" : COLORS.lineStrong}`,
        borderRadius: 28,
        overflow: "hidden",
        boxShadow:
          "0 38px 110px rgba(0,0,0,0.52), inset 0 1px 0 rgba(255,255,255,0.06)",
        color: ink,
        fontFamily: FONT_SANS,
        ...style,
      }}
    >
      <div
        style={{
          height: 58,
          borderBottom: `1px solid ${line}`,
          display: "flex",
          alignItems: "center",
          padding: "0 22px",
          gap: 12,
          background: light ? "rgba(255,255,255,0.72)" : "rgba(255,255,255,0.018)",
        }}
      >
        {[COLORS.red, COLORS.amber, COLORS.green].map((color) => (
          <span
            key={color}
            style={{
              width: 10,
              height: 10,
              borderRadius: 999,
              backgroundColor: color,
              opacity: 0.8,
            }}
          />
        ))}
        <div
          style={{
            marginLeft: 16,
            height: 30,
            minWidth: 400,
            borderRadius: 9,
            border: `1px solid ${line}`,
            background: light ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.025)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: FONT_MONO,
            fontSize: 12,
            color: light ? COLORS.darkMuted : COLORS.inkFaint,
            letterSpacing: "0.01em",
          }}
        >
          {title}
        </div>
      </div>
      {children}
    </div>
  );
}

export function EvidenceTag({
  children,
  tone = "observed",
  style,
}: {
  children: ReactNode;
  tone?: "observed" | "inferred" | "uncertain" | "accent";
  style?: CSSProperties;
}) {
  const color =
    tone === "observed"
      ? COLORS.green
      : tone === "inferred"
        ? COLORS.amber
        : tone === "uncertain"
          ? COLORS.red
          : COLORS.accent;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "5px 9px",
        borderRadius: 6,
        border: `1px solid ${color}55`,
        backgroundColor: `${color}18`,
        color,
        fontFamily: FONT_MONO,
        fontSize: 10,
        fontWeight: 600,
        letterSpacing: "0.08em",
        textTransform: "uppercase",
        ...style,
      }}
    >
      {children}
    </span>
  );
}

export function Waveform({
  width = 820,
  height = 110,
  color = COLORS.accent,
}: {
  width?: number;
  height?: number;
  color?: string;
}) {
  const frame = useCurrentFrame();
  const bars = 88;
  const values = Array.from({ length: bars }, (_, index) => {
    const base =
      0.16 +
      Math.abs(Math.sin(index * 0.71) * 0.35 + Math.sin(index * 0.19) * 0.22);
    const pulse = 0.72 + Math.sin(frame / 9 + index * 0.17) * 0.28;
    return Math.min(1, base * pulse);
  });
  return (
    <div
      style={{
        width,
        height,
        display: "flex",
        alignItems: "center",
        gap: 3,
        overflow: "hidden",
      }}
    >
      {values.map((value, index) => (
        <span
          key={index}
          style={{
            flex: 1,
            minWidth: 2,
            height: Math.max(4, value * height),
            borderRadius: 3,
            backgroundColor: color,
            opacity: 0.22 + value * 0.68,
            boxShadow: index % 9 === 0 ? `0 0 12px ${color}50` : undefined,
          }}
        />
      ))}
    </div>
  );
}

export function BankingFrame({
  compact = false,
  highlight = false,
  style,
}: {
  compact?: boolean;
  highlight?: boolean;
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const shimmer = interpolate(Math.sin(frame / 19), [-1, 1], [0.3, 0.8], CLAMP);
  return (
    <div
      style={{
        width: compact ? 430 : 570,
        borderRadius: compact ? 22 : 30,
        padding: compact ? 18 : 24,
        background: "linear-gradient(155deg, #F8F9FB 0%, #EDF0F6 100%)",
        boxShadow: "0 22px 60px rgba(0,0,0,0.2)",
        color: "#1C2030",
        fontFamily: FONT_SANS,
        border: highlight ? `2px solid ${COLORS.accent}` : "1px solid rgba(0,0,0,0.08)",
        position: "relative",
        overflow: "hidden",
        ...style,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <div style={{ fontSize: compact ? 10 : 12, color: "#73798A", letterSpacing: "0.08em" }}>
            GOOD MORNING
          </div>
          <div style={{ fontSize: compact ? 20 : 26, fontWeight: 720, marginTop: 4 }}>
            Alex Morgan
          </div>
        </div>
        <div
          style={{
            width: compact ? 34 : 42,
            height: compact ? 34 : 42,
            borderRadius: 999,
            background: "linear-gradient(145deg, #6F86FF, #3A55D6)",
            display: "grid",
            placeItems: "center",
            color: "white",
            fontWeight: 700,
            fontSize: compact ? 12 : 14,
          }}
        >
          AM
        </div>
      </div>
      <div
        style={{
          marginTop: compact ? 16 : 22,
          borderRadius: compact ? 16 : 20,
          padding: compact ? 16 : 22,
          background: "linear-gradient(135deg, #252A3A 0%, #111420 100%)",
          color: "white",
          boxShadow: "0 16px 35px rgba(25,31,51,0.25)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: compact ? 10 : 12, color: "#B9BFD0" }}>Checking balance</span>
          <span style={{ fontSize: compact ? 9 : 11, color: "#8E96AE", fontFamily: FONT_MONO }}>
            •••• 2841
          </span>
        </div>
        <div style={{ marginTop: 10, fontSize: compact ? 28 : 38, fontWeight: 720, letterSpacing: "-0.04em" }}>
          $12,480.65
        </div>
        <div style={{ marginTop: 12, display: "flex", gap: 9 }}>
          <div
            style={{
              padding: compact ? "7px 10px" : "8px 12px",
              borderRadius: 9,
              background: `rgba(123,147,255,${shimmer})`,
              fontSize: compact ? 9 : 11,
              fontWeight: 650,
            }}
          >
            Send money
          </div>
          <div
            style={{
              padding: compact ? "7px 10px" : "8px 12px",
              borderRadius: 9,
              background: "rgba(255,255,255,0.10)",
              fontSize: compact ? 9 : 11,
              fontWeight: 650,
            }}
          >
            Add funds
          </div>
        </div>
      </div>
      <div style={{ marginTop: compact ? 18 : 24, fontSize: compact ? 12 : 14, fontWeight: 700 }}>
        Recent transactions
      </div>
      <div style={{ display: "grid", gap: compact ? 8 : 11, marginTop: 10 }}>
        {[
          ["Whole Foods", "Groceries", "−$84.20", "#EAF0FF"],
          ["Figma", "Software", "−$18.00", "#EDE8FF"],
          ["Salary", "Income", "+$4,200.00", "#E8FAF1"],
        ].map(([name, type, amount, color], index) => (
          <div
            key={name}
            style={{
              display: "grid",
              gridTemplateColumns: "34px 1fr auto",
              alignItems: "center",
              gap: 10,
              padding: compact ? "8px 10px" : "10px 12px",
              borderRadius: 12,
              background: "rgba(255,255,255,0.78)",
              border: "1px solid rgba(18,21,30,0.055)",
              opacity: 0.72 + index * 0.1,
            }}
          >
            <span
              style={{
                width: compact ? 28 : 34,
                height: compact ? 28 : 34,
                borderRadius: 10,
                background: color,
                display: "grid",
                placeItems: "center",
                color: "#38405A",
                fontSize: compact ? 10 : 12,
                fontWeight: 750,
              }}
            >
              {name.slice(0, 1)}
            </span>
            <span>
              <div style={{ fontSize: compact ? 10 : 12, fontWeight: 680 }}>{name}</div>
              <div style={{ fontSize: compact ? 8 : 10, color: "#777E90", marginTop: 2 }}>{type}</div>
            </span>
            <span style={{ fontSize: compact ? 10 : 12, fontWeight: 720 }}>{amount}</span>
          </div>
        ))}
      </div>
      <div
        style={{
          marginTop: compact ? 16 : 22,
          borderTop: "1px solid rgba(18,21,30,0.08)",
          paddingTop: compact ? 10 : 14,
          display: "flex",
          justifyContent: "space-around",
          fontSize: compact ? 8 : 10,
          color: "#777E90",
          fontWeight: 600,
        }}
      >
        <span>Home</span><span>Cards</span><span>Send</span><span>Profile</span>
      </div>
      {highlight && (
        <div
          style={{
            position: "absolute",
            left: compact ? 18 : 26,
            top: compact ? 112 : 128,
            border: `2px solid ${COLORS.accent}`,
            borderRadius: 16,
            width: compact ? 394 : 518,
            height: compact ? 174 : 212,
            boxShadow: `0 0 0 7px ${COLORS.accent}18, 0 0 38px ${COLORS.accent}35`,
          }}
        />
      )}
    </div>
  );
}

export function MediaTile({
  kind,
  label,
  sublabel,
  accent,
  style,
}: {
  kind: "video" | "audio" | "image" | "pdf";
  label: string;
  sublabel: string;
  accent: string;
  style?: CSSProperties;
}) {
  return (
    <div
      style={{
        width: 248,
        padding: 22,
        borderRadius: 22,
        background: "linear-gradient(155deg, rgba(27,31,43,0.96), rgba(14,16,23,0.94))",
        border: `1px solid ${COLORS.line}`,
        boxShadow: "0 24px 60px rgba(0,0,0,0.34)",
        ...style,
      }}
    >
      <div
        style={{
          width: 50,
          height: 50,
          borderRadius: 15,
          display: "grid",
          placeItems: "center",
          background: `${accent}18`,
          border: `1px solid ${accent}38`,
        }}
      >
        <Icon name={kind} color={accent} size={28} />
      </div>
      <div style={{ marginTop: 20, fontSize: 19, fontWeight: 700, color: COLORS.ink }}>{label}</div>
      <div style={{ marginTop: 6, fontSize: 13, color: COLORS.inkMuted, lineHeight: 1.4 }}>{sublabel}</div>
    </div>
  );
}
