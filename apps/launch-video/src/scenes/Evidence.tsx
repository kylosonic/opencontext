import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FadeIn, Kicker, SceneShell } from "../lib";
import { BankingFrame, EvidenceTag } from "../ProductUI";
import { CLAMP, COLORS, FONT_MONO } from "../theme";

const CLAIMS = [
  ["E0001", "00:01", "OBSERVED", "Alex introduces the SwiftBank walkthrough.", "transcript"],
  ["E0002", "00:04", "OBSERVED", "A checking balance and recent transactions are visible.", "visual"],
  ["E0003", "00:12", "INFERRED", "The user is preparing to send $45.00.", "interaction"],
] as const;

export function Evidence({ duration }: { duration: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const selection = interpolate(frame, [66, 88], [0, 1], CLAMP);
  const cardIn = spring({ frame: frame - 20, fps, config: { damping: 190, stiffness: 105 } });
  const sourceX = interpolate(frame, [0, 102], [1560, 1320], CLAMP);
  const sourceY = interpolate(frame, [0, 102], [830, 615], CLAMP);
  return (
    <SceneShell duration={duration}>
      <div style={{ position: "absolute", left: 126, top: 74 }}>
        <FadeIn delay={0} y={10}><Kicker color={COLORS.green}>Evidence by default</Kicker></FadeIn>
        <FadeIn delay={8} y={22} style={{ marginTop: 18 }}>
          <div style={{ fontSize: 71, lineHeight: 1.02, fontWeight: 760, letterSpacing: "-0.06em" }}>Every claim keeps its source.</div>
        </FadeIn>
      </div>
      <FadeIn delay={20} y={14} style={{ position: "absolute", right: 126, top: 126, width: 570, textAlign: "right" }}>
        <div style={{ color: COLORS.inkMuted, fontSize: 20, lineHeight: 1.5 }}>Jump to the exact moment. Confirm or flag the claim. Keep the reviewer note with the handoff.</div>
      </FadeIn>

      <div
        style={{
          position: "absolute",
          left: 126,
          top: 284,
          width: 790,
          height: 600,
          borderRadius: 27,
          border: `1px solid ${COLORS.line}`,
          background: "radial-gradient(circle at 50% 45%, rgba(123,147,255,0.12), transparent 55%), rgba(13,15,22,0.92)",
          boxShadow: "0 34px 100px rgba(0,0,0,0.38)",
          overflow: "hidden",
          opacity: cardIn,
          transform: `translateX(${interpolate(cardIn, [0, 1], [-46, 0])}px)`,
        }}
      >
        <div style={{ height: 55, borderBottom: `1px solid ${COLORS.line}`, display: "flex", alignItems: "center", padding: "0 20px", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            {[COLORS.red, COLORS.amber, COLORS.green].map((color) => <span key={color} style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: color, opacity: 0.7 }} />)}
            <span style={{ marginLeft: 12, fontFamily: FONT_MONO, fontSize: 11, color: COLORS.inkFaint }}>SOURCE · 00:04</span>
          </div>
          <EvidenceTag tone="observed">Observed</EvidenceTag>
        </div>
        <div style={{ height: 430, display: "grid", placeItems: "center", position: "relative" }}>
          <BankingFrame compact highlight={selection > 0.5} style={{ transform: `scale(1.07) translateY(${Math.sin(frame / 21) * 2}px)` }} />
          <div style={{ position: "absolute", left: 20, right: 20, bottom: 17, height: 36, borderRadius: 10, border: `1px solid ${COLORS.line}`, background: "rgba(0,0,0,0.28)", display: "flex", alignItems: "center", padding: "0 13px", gap: 12 }}>
            <span style={{ color: COLORS.accent, fontSize: 12 }}>▶</span>
            <div style={{ flex: 1, height: 4, borderRadius: 99, backgroundColor: "rgba(255,255,255,0.09)" }}><div style={{ width: "31%", height: "100%", borderRadius: 99, backgroundColor: COLORS.accent }} /></div>
            <span style={{ fontFamily: FONT_MONO, fontSize: 9, color: COLORS.inkFaint }}>00:04 / 02:18</span>
          </div>
        </div>
        <div style={{ padding: "20px 24px", borderTop: `1px solid ${COLORS.line}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontFamily: FONT_MONO, fontSize: 11, color: COLORS.inkFaint, letterSpacing: "0.07em" }}>VISUAL OBSERVATION</div>
          <div style={{ color: COLORS.green, fontFamily: FONT_MONO, fontSize: 11 }}>SOURCE VERIFIED</div>
        </div>
      </div>

      <div
        style={{
          position: "absolute",
          left: 982,
          top: 284,
          width: 812,
          height: 600,
          borderRadius: 27,
          border: `1px solid ${COLORS.line}`,
          background: "linear-gradient(155deg, rgba(21,25,35,0.97), rgba(11,13,19,0.97))",
          padding: "25px 27px",
          boxShadow: "0 34px 100px rgba(0,0,0,0.38)",
          opacity: cardIn,
          transform: `translateX(${interpolate(cardIn, [0, 1], [46, 0])}px)`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-0.025em" }}>Evidence review</div>
            <div style={{ marginTop: 6, color: COLORS.inkFaint, fontSize: 12 }}>Check every extracted claim against the source.</div>
          </div>
          <EvidenceTag tone="accent">3 / 18 claims</EvidenceTag>
        </div>
        <div style={{ marginTop: 21, display: "grid", gap: 11 }}>
          {CLAIMS.map(([id, time, certainty, claim, type], index) => {
            const active = index === 1;
            const highlight = active ? selection : 0;
            return (
              <div
                key={id}
                style={{
                  borderRadius: 15,
                  border: `1px solid ${interpolate(highlight, [0, 1], [0, 1]) > 0.5 ? COLORS.accent : COLORS.line}`,
                  background: highlight > 0.1 ? `rgba(123,147,255,${0.07 + highlight * 0.06})` : "rgba(255,255,255,0.018)",
                  padding: "17px 18px",
                  transform: `translateX(${highlight * 7}px)`,
                  boxShadow: highlight > 0.1 ? `0 0 0 4px ${COLORS.accent}0B, 0 14px 40px ${COLORS.accent}0D` : "none",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  <EvidenceTag tone={certainty === "INFERRED" ? "inferred" : "observed"}>{certainty}</EvidenceTag>
                  <span style={{ color: COLORS.inkFaint, fontFamily: FONT_MONO, fontSize: 10 }}>{id} · {type}</span>
                  <span style={{ marginLeft: "auto", color: active && highlight > 0.2 ? COLORS.accent : COLORS.inkFaint, fontFamily: FONT_MONO, fontSize: 10 }}>{time} ↗</span>
                </div>
                <div style={{ marginTop: 12, color: COLORS.ink, fontSize: 15, lineHeight: 1.45 }}>{claim}</div>
              </div>
            );
          })}
        </div>
        <div style={{ marginTop: 17, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          {['Reviewer note', 'Suggested correction'].map((label) => (
            <div key={label} style={{ borderRadius: 12, border: `1px solid ${COLORS.line}`, padding: "12px 13px", color: COLORS.inkFaint, fontSize: 11, background: "rgba(255,255,255,0.013)" }}>{label}<div style={{ marginTop: 8, height: 24, borderRadius: 6, background: "rgba(255,255,255,0.018)" }} /></div>
          ))}
        </div>
      </div>

      <svg style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none", opacity: selection }} width="1920" height="1080">
        <path d="M 1040 451 C 950 430, 920 448, 858 477" stroke={COLORS.accent} strokeWidth="2" fill="none" strokeDasharray="7 7" />
        <circle cx="1040" cy="451" r="5" fill={COLORS.accent} />
        <circle cx="858" cy="477" r="5" fill={COLORS.accent} />
      </svg>

      <div style={{ position: "absolute", left: sourceX, top: sourceY, opacity: frame < 110 ? 1 : 0, filter: "drop-shadow(0 4px 7px rgba(0,0,0,0.5))" }}>
        <svg width="27" height="37" viewBox="0 0 28 38" fill="none"><path d="M3 2.5v26.8l7.1-6.4 4.8 11 5-2.2-4.9-10.9H25L3 2.5Z" fill="white" stroke="#191B22" strokeWidth="2" strokeLinejoin="round" /></svg>
      </div>

      <FadeIn delay={128} y={18} style={{ position: "absolute", left: 0, right: 0, bottom: 53, display: "flex", justifyContent: "center", gap: 12 }}>
        {[
          ['OBSERVED', COLORS.green],
          ['INFERRED', COLORS.amber],
          ['UNCERTAIN', COLORS.red],
        ].map(([label, color]) => (
          <div key={String(label)} style={{ display: "flex", alignItems: "center", gap: 9, padding: "9px 13px", borderRadius: 999, border: `1px solid ${String(color)}30`, color: String(color), background: `${String(color)}0C`, fontFamily: FONT_MONO, fontSize: 10, letterSpacing: "0.08em" }}>
            <span style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: String(color) }} />{label}
          </div>
        ))}
      </FadeIn>
    </SceneShell>
  );
}
