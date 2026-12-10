import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { AnimatedLogo } from "../Logo";
import { FadeIn, Kicker, SceneShell, WordReveal } from "../lib";
import { CLAMP, COLORS, FONT_MONO } from "../theme";

export function Finale({ duration }: { duration: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const bloom = spring({ frame, fps, config: { damping: 200, stiffness: 70 } });
  const ringScale = interpolate(frame, [0, duration], [0.8, 1.15], CLAMP);
  return (
    <SceneShell duration={duration}>
      <div style={{ position: "absolute", left: "50%", top: 410, width: 970, height: 970, borderRadius: "50%", transform: `translate(-50%, -50%) scale(${ringScale})`, border: `1px solid ${COLORS.accent}18`, boxShadow: `0 0 150px ${COLORS.accent}12 inset` }} />
      <div style={{ position: "absolute", left: "50%", top: 410, width: 700, height: 700, borderRadius: "50%", transform: `translate(-50%, -50%) scale(${1 + bloom * 0.06})`, border: `1px solid ${COLORS.accent}24` }} />
      <div style={{ position: "absolute", left: "50%", top: 410, width: 490, height: 490, borderRadius: "50%", transform: "translate(-50%, -50%)", background: `radial-gradient(circle, ${COLORS.accent}${Math.round(bloom * 35).toString(16).padStart(2, "0")}, transparent 68%)` }} />

      <div style={{ position: "absolute", left: 0, right: 0, top: 206, textAlign: "center" }}>
        <FadeIn delay={0} y={12} style={{ display: "flex", justifyContent: "center" }}>
          <Kicker style={{ justifyContent: "center" }}>Media in. Context out.</Kicker>
        </FadeIn>
        <div style={{ marginTop: 50, display: "flex", justifyContent: "center" }}>
          <AnimatedLogo size={94} wordmarkSize={42} delay={2} />
        </div>
        <div style={{ marginTop: 58, fontSize: 76, lineHeight: 1.04, fontWeight: 760, letterSpacing: "-0.06em", color: COLORS.ink }}>
          <WordReveal delay={20} stagger={4}>Give text-only AI agents</WordReveal>
          <br />
          <span style={{ color: COLORS.accent }}><WordReveal delay={46} stagger={5}>eyes and ears.</WordReveal></span>
        </div>
        <FadeIn delay={78} y={18} style={{ marginTop: 32 }}>
          <div style={{ fontSize: 20, color: COLORS.inkMuted }}>Open source. Provider-agnostic. Evidence-first.</div>
        </FadeIn>
        <FadeIn delay={100} y={16} style={{ marginTop: 52 }}>
          <div style={{ display: "flex", justifyContent: "center", gap: 12 }}>
            <div style={{ padding: "13px 18px", borderRadius: 11, background: COLORS.accent, color: COLORS.white, fontFamily: FONT_MONO, fontSize: 12, fontWeight: 600, boxShadow: `0 16px 42px ${COLORS.accentStrong}38` }}>TRY THE DEMO</div>
            <div style={{ padding: "13px 18px", borderRadius: 11, border: `1px solid ${COLORS.lineStrong}`, background: "rgba(255,255,255,0.025)", color: COLORS.ink, fontFamily: FONT_MONO, fontSize: 12 }}>GITHUB.COM/KYLOSONIC/OPENCONTEXT</div>
          </div>
        </FadeIn>
        <FadeIn delay={126} y={10} style={{ marginTop: 30 }}>
          <div style={{ display: "flex", justifyContent: "center", gap: 22, color: COLORS.inkFaint, fontFamily: FONT_MONO, fontSize: 10, letterSpacing: "0.09em" }}>
            <span>MIT LICENSED</span><span>·</span><span>OPENCONTEXT-SWART.VERCEL.APP</span><span>·</span><span>WORKING PREVIEW</span>
          </div>
        </FadeIn>
      </div>
    </SceneShell>
  );
}
