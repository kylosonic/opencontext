import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { AnimatedLogo } from "../Logo";
import { FadeIn, Icon, Kicker, SceneShell, WordReveal } from "../lib";
import { CLAMP, COLORS, FONT_MONO } from "../theme";

const INPUTS = [
  ["video", "VIDEO", "Screen recordings"],
  ["audio", "AUDIO", "Voice + sound"],
  ["image", "IMAGES", "UI + documents"],
  ["pdf", "PDF", "Page-based sources"],
] as const;

export function Introduction({ duration }: { duration: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const lineProgress = spring({ frame: frame - 14, fps, config: { damping: 200 } });
  const ring = interpolate(frame, [0, 145], [0.84, 1.05], CLAMP);
  return (
    <SceneShell duration={duration}>
      <div style={{ position: "absolute", left: 126, top: 94 }}>
        <AnimatedLogo size={54} wordmarkSize={26} />
      </div>

      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "43%",
          width: 1040,
          height: 480,
          transform: `translate(-50%, -50%) scale(${ring})`,
          borderRadius: "50%",
          border: `1px solid ${COLORS.accent}16`,
          boxShadow: `0 0 120px ${COLORS.accent}10 inset`,
        }}
      />
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: 347,
          width: 870,
          height: 2,
          background: `linear-gradient(90deg, transparent, ${COLORS.accent}${Math.round(lineProgress * 70).toString(16).padStart(2, "0")}, transparent)`,
          transform: "translateX(-50%)",
          filter: "blur(0.2px)",
        }}
      />

      <div style={{ position: "absolute", inset: "0 126px", top: 225, textAlign: "center" }}>
        <FadeIn delay={5} y={12}>
          <Kicker style={{ justifyContent: "center" }}>Introducing OpenContext</Kicker>
        </FadeIn>
        <div
          style={{
            marginTop: 34,
            fontSize: 106,
            lineHeight: 0.98,
            fontWeight: 760,
            letterSpacing: "-0.065em",
            color: COLORS.ink,
          }}
        >
          <div>
            <WordReveal delay={12} stagger={3}>Your agents can read.</WordReveal>
          </div>
          <div style={{ marginTop: 14, color: COLORS.accent }}>
            <WordReveal delay={31} stagger={4}>Now they can watch.</WordReveal>
          </div>
        </div>
        <FadeIn delay={58} y={18} style={{ marginTop: 32 }}>
          <div
            style={{
              fontSize: 24,
              color: COLORS.inkMuted,
              lineHeight: 1.45,
              maxWidth: 760,
              margin: "0 auto",
              letterSpacing: "-0.018em",
            }}
          >
            Turn videos, recordings, images, and PDFs into structured context
            <br />that text-only AI models can actually understand.
          </div>
        </FadeIn>
      </div>

      <div
        style={{
          position: "absolute",
          left: 150,
          right: 150,
          bottom: 100,
          display: "grid",
          gridTemplateColumns: "repeat(4, 1fr)",
          gap: 18,
        }}
      >
        {INPUTS.map(([kind, label, detail], index) => {
          const progress = spring({
            frame: frame - 70 - index * 5,
            fps,
            config: { damping: 190, stiffness: 120 },
          });
          return (
            <div
              key={label}
              style={{
                opacity: progress,
                transform: `translateY(${interpolate(progress, [0, 1], [34, 0])}px)`,
                display: "flex",
                alignItems: "center",
                gap: 16,
                padding: "18px 20px",
                borderRadius: 18,
                border: `1px solid ${COLORS.line}`,
                background: "rgba(18,21,30,0.72)",
                boxShadow: "0 16px 40px rgba(0,0,0,0.22)",
              }}
            >
              <div
                style={{
                  width: 47,
                  height: 47,
                  display: "grid",
                  placeItems: "center",
                  borderRadius: 14,
                  background: `${COLORS.accent}16`,
                  border: `1px solid ${COLORS.accent}28`,
                }}
              >
                <Icon name={kind} size={25} color={COLORS.accent} />
              </div>
              <div>
                <div style={{ color: COLORS.ink, fontSize: 13, fontWeight: 720, fontFamily: FONT_MONO, letterSpacing: "0.08em" }}>{label}</div>
                <div style={{ color: COLORS.inkFaint, fontSize: 13, marginTop: 4 }}>{detail}</div>
              </div>
            </div>
          );
        })}
      </div>
    </SceneShell>
  );
}
