import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FadeIn, Icon, Kicker, SceneShell } from "../lib";
import { MediaTile } from "../ProductUI";
import { CLAMP, COLORS, FONT_MONO } from "../theme";

const CARDS = [
  { kind: "video", label: "Screen recording", sublabel: "7 min · checkout flow", accent: COLORS.accent, x: 1040, y: 248, rotate: -4 },
  { kind: "audio", label: "Voice memo", sublabel: "4 min · product feedback", accent: COLORS.cyan, x: 1320, y: 322, rotate: 4 },
  { kind: "image", label: "UI references", sublabel: "18 images · design review", accent: COLORS.amber, x: 1112, y: 550, rotate: 3 },
  { kind: "pdf", label: "Product spec", sublabel: "42 pages · onboarding", accent: COLORS.green, x: 1402, y: 592, rotate: -3 },
] as const;

export function Problem({ duration }: { duration: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const terminal = spring({ frame: frame - 62, fps, config: { damping: 190, stiffness: 110 } });
  const cursorX = interpolate(frame, [0, 170], [590, 1030], CLAMP);
  return (
    <SceneShell duration={duration}>
      <div style={{ position: "absolute", left: 126, top: 110, width: 780 }}>
        <FadeIn delay={0} y={10}>
          <Kicker color={COLORS.inkFaint}>The visual gap</Kicker>
        </FadeIn>
        <FadeIn delay={10} y={24} style={{ marginTop: 34 }}>
          <div style={{ fontSize: 82, lineHeight: 1.02, fontWeight: 750, letterSpacing: "-0.06em" }}>
            Your agent sees
            <br />
            the code.
          </div>
        </FadeIn>
        <FadeIn delay={34} y={24} style={{ marginTop: 14 }}>
          <div style={{ fontSize: 82, lineHeight: 1.02, fontWeight: 750, letterSpacing: "-0.06em", color: COLORS.accent }}>
            It still can't see
            <br />
            the product.
          </div>
        </FadeIn>
        <FadeIn delay={72} y={16} style={{ marginTop: 38 }}>
          <div style={{ fontSize: 23, lineHeight: 1.55, color: COLORS.inkMuted, maxWidth: 670 }}>
            The context that matters most is often visual: product demos, UI walkthroughs,
            design reviews, and recordings of the bug in action.
          </div>
        </FadeIn>
      </div>

      <div
        style={{
          position: "absolute",
          left: 860,
          top: 125,
          width: 730,
          height: 525,
          borderRadius: 36,
          border: `1px solid ${COLORS.line}`,
          background:
            "radial-gradient(circle at 35% 20%, rgba(123,147,255,0.13), transparent 38%), rgba(12,14,20,0.76)",
          overflow: "hidden",
          boxShadow: "0 40px 110px rgba(0,0,0,0.35)",
        }}
      >
        <div
          style={{
            position: "absolute",
            left: 52,
            top: 46,
            right: 52,
            height: 372,
            borderRadius: 22,
            border: `1px solid ${COLORS.lineStrong}`,
            background: "linear-gradient(145deg, rgba(23,27,38,0.98), rgba(10,12,17,0.98))",
            boxShadow: "0 28px 80px rgba(0,0,0,0.45)",
            overflow: "hidden",
          }}
        >
          <div style={{ height: 46, padding: "0 18px", display: "flex", alignItems: "center", gap: 9, borderBottom: `1px solid ${COLORS.line}` }}>
            {[COLORS.red, COLORS.amber, COLORS.green].map((color) => (
              <span key={color} style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: color, opacity: 0.7 }} />
            ))}
            <span style={{ marginLeft: 14, fontFamily: FONT_MONO, fontSize: 11, color: COLORS.inkFaint }}>text-only-agent</span>
          </div>
          <div style={{ padding: 30, fontFamily: FONT_MONO, fontSize: 16, lineHeight: 1.75, color: COLORS.inkMuted }}>
            <div><span style={{ color: COLORS.accent }}>›</span> Review checkout-walkthrough.mp4</div>
            <div style={{ marginTop: 12, color: COLORS.inkFaint }}>Reading file metadata…</div>
            <div style={{ marginTop: 22, opacity: terminal, transform: `translateY(${interpolate(terminal, [0, 1], [18, 0])}px)` }}>
              <div style={{ color: COLORS.red }}>✕ No visual input available</div>
              <div style={{ marginTop: 14, color: COLORS.inkFaint, fontSize: 14 }}>
                Cannot inspect frames, speech, UI states, or visible text.
              </div>
            </div>
          </div>
          <div style={{ position: "absolute", left: 30 + (cursorX - 590) * 0.18, top: 255, color: COLORS.white, fontSize: 28, filter: "drop-shadow(0 3px 8px rgba(0,0,0,0.5))" }}>↗</div>
        </div>
        <div style={{ position: "absolute", left: 52, right: 52, bottom: 34, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, color: COLORS.inkFaint, fontSize: 14 }}>
            <Icon name="lock" size={20} color={COLORS.inkFaint} />
            The recording stays invisible
          </div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 12, color: COLORS.red, letterSpacing: "0.08em" }}>CONTEXT LOST</div>
        </div>
      </div>

      {CARDS.map((card, index) => {
        const progress = spring({
          frame: frame - 22 - index * 8,
          fps,
          config: { damping: 200, stiffness: 100 },
        });
        return (
          <div
            key={card.label}
            style={{
              position: "absolute",
              left: card.x,
              top: card.y,
              opacity: progress * 0.68,
              transform: `translateY(${interpolate(progress, [0, 1], [36, 0])}px) rotate(${card.rotate}deg) scale(${0.84 + progress * 0.16})`,
            }}
          >
            <MediaTile kind={card.kind} label={card.label} sublabel={card.sublabel} accent={card.accent} />
          </div>
        );
      })}

      <FadeIn delay={118} y={20} style={{ position: "absolute", left: 860, top: 720, width: 730, textAlign: "center" }}>
        <div style={{ fontFamily: FONT_MONO, fontSize: 14, color: COLORS.accent, letterSpacing: "0.16em" }}>
          OPENCONTEXT CLOSES THE GAP
        </div>
      </FadeIn>
    </SceneShell>
  );
}
