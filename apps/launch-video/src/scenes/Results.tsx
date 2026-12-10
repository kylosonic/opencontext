import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FadeIn, Kicker, SceneShell } from "../lib";
import { BankingFrame, BrowserChrome, EvidenceTag } from "../ProductUI";
import { CLAMP, COLORS, FONT_MONO } from "../theme";

const TABS = ["Transcript", "Visual", "Timeline", "OCR", "Agent context", "Evidence review"];

export function Results({ duration }: { duration: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const windowIn = spring({ frame: frame - 8, fps, config: { damping: 200, stiffness: 95 } });
  const tabShift = interpolate(frame, [62, 96], [0, 1], CLAMP);
  const contextIn = spring({ frame: frame - 88, fps, config: { damping: 180, stiffness: 110 } });
  return (
    <SceneShell duration={duration}>
      <div style={{ position: "absolute", left: 126, top: 66 }}>
        <FadeIn delay={0} y={10}><Kicker>Results that explain themselves</Kicker></FadeIn>
        <FadeIn delay={8} y={20} style={{ marginTop: 17 }}>
          <div style={{ fontSize: 63, lineHeight: 1, fontWeight: 760, letterSpacing: "-0.058em" }}>The whole story, linked.</div>
        </FadeIn>
      </div>
      <FadeIn delay={19} y={14} style={{ position: "absolute", right: 126, top: 118, textAlign: "right", width: 620 }}>
        <div style={{ fontSize: 19, color: COLORS.inkMuted, lineHeight: 1.5 }}>Speech, visuals, OCR, timeline, and developer context in one navigable result.</div>
      </FadeIn>

      <div
        style={{
          position: "absolute",
          left: 165,
          top: 220,
          width: 1590,
          opacity: windowIn,
          transform: `translateY(${interpolate(windowIn, [0, 1], [70, 0])}px) scale(${interpolate(windowIn, [0, 1], [0.965, 1])})`,
        }}
      >
        <BrowserChrome title="opencontext.app / jobs / 3f7b9c2a">
          <div style={{ padding: "26px 30px 28px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <div style={{ fontSize: 25, fontWeight: 720, letterSpacing: "-0.035em" }}>checkout-walkthrough.mp4</div>
                <div style={{ marginTop: 6, color: COLORS.inkFaint, fontFamily: FONT_MONO, fontSize: 11 }}>JOB 3F7B9C2A · COMPLETED · MEDIUM · 02:18</div>
              </div>
              <div style={{ display: "flex", gap: 9 }}>
                <EvidenceTag tone="observed">Completed</EvidenceTag>
                <EvidenceTag tone="accent">18 evidence</EvidenceTag>
                <EvidenceTag tone="accent">42 frames</EvidenceTag>
              </div>
            </div>
            <div style={{ marginTop: 22, height: 42, borderBottom: `1px solid ${COLORS.line}`, display: "flex", alignItems: "flex-start", gap: 30, position: "relative" }}>
              {TABS.map((tab, index) => {
                const active = index === 1 ? tabShift < 0.5 : index === 4 ? tabShift >= 0.5 : false;
                return <div key={tab} style={{ color: active ? COLORS.ink : COLORS.inkFaint, fontSize: 12, fontWeight: active ? 650 : 500, paddingBottom: 13, borderBottom: active ? `2px solid ${COLORS.accent}` : "2px solid transparent" }}>{tab}</div>;
              })}
            </div>

            <div style={{ marginTop: 22, display: "grid", gridTemplateColumns: "1.08fr 0.92fr", gap: 20 }}>
              <div style={{ minHeight: 424, borderRadius: 18, border: `1px solid ${COLORS.line}`, background: "radial-gradient(circle at 50% 35%, rgba(123,147,255,0.11), transparent 55%), rgba(255,255,255,0.015)", padding: 24, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                <BankingFrame compact style={{ transform: `translateY(${Math.sin(frame / 24) * 3}px)` }} />
                <div style={{ position: "absolute", left: 744, bottom: 184, display: "flex", gap: 8 }}>
                  {["00:04", "SEND MONEY", "CHECKING"].map((label, index) => (
                    <span key={label} style={{ padding: "7px 10px", borderRadius: 8, border: `1px solid ${index === 0 ? COLORS.accent + "55" : COLORS.line}`, background: index === 0 ? `${COLORS.accent}15` : "rgba(255,255,255,0.03)", color: index === 0 ? COLORS.accent : COLORS.inkFaint, fontFamily: FONT_MONO, fontSize: 9 }}>{label}</span>
                  ))}
                </div>
              </div>

              <div style={{ borderRadius: 18, border: `1px solid ${COLORS.line}`, background: "#0D0F15", overflow: "hidden", opacity: 0.65 + contextIn * 0.35, transform: `translateX(${interpolate(contextIn, [0, 1], [26, 0])}px)` }}>
                <div style={{ height: 46, padding: "0 17px", borderBottom: `1px solid ${COLORS.line}`, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 11, color: COLORS.inkMuted, letterSpacing: "0.08em" }}>AGENT CONTEXT</span>
                  <span style={{ color: COLORS.accent, fontFamily: FONT_MONO, fontSize: 10 }}>MARKDOWN</span>
                </div>
                <div style={{ padding: "21px 20px", fontFamily: FONT_MONO, fontSize: 11.2, lineHeight: 1.78, color: "#C7CBD5" }}>
                  <div style={{ color: COLORS.accent }}>## Checkout walkthrough</div>
                  <div style={{ marginTop: 12 }}>The user reviews a checking balance and</div>
                  <div>opens <span style={{ color: COLORS.white }}>Send money</span>.</div>
                  <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 7 }}>
                    <span style={{ color: COLORS.green }}>VISUAL:</span>
                    <span>Transfer form appears.</span>
                    <EvidenceTag>E0002 · 00:04</EvidenceTag>
                  </div>
                  <div style={{ marginTop: 12 }}>Recipient and amount fields are visible.</div>
                  <div style={{ marginTop: 12 }}><span style={{ color: COLORS.amber }}>INFERRED:</span> The user</div>
                  <div>is preparing to send $45.</div>
                  <EvidenceTag tone="inferred" style={{ marginTop: 7 }}>E0005 · 00:12 · inferred</EvidenceTag>
                  <div style={{ marginTop: 16, color: COLORS.inkFaint }}>---</div>
                  <div style={{ marginTop: 13, color: COLORS.inkFaint }}>128 transcript segments · 42 observations</div>
                </div>
              </div>
            </div>

            <div style={{ marginTop: 20, borderRadius: 16, border: `1px solid ${COLORS.line}`, background: "rgba(255,255,255,0.015)", padding: "17px 20px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 10, color: COLORS.inkFaint, letterSpacing: "0.1em" }}>ALIGNED TIMELINE</span>
                <span style={{ fontFamily: FONT_MONO, fontSize: 10, color: COLORS.inkFaint }}>02:18</span>
              </div>
              <div style={{ marginTop: 13, height: 25, position: "relative", borderRadius: 7, background: "rgba(255,255,255,0.035)", overflow: "hidden" }}>
                {[
                  [2, 19, COLORS.accent],
                  [24, 10, COLORS.cyan],
                  [38, 17, COLORS.green],
                  [61, 8, COLORS.amber],
                  [74, 18, COLORS.accent],
                ].map(([left, width, color], index) => (
                  <div key={index} style={{ position: "absolute", left: `${left}%`, width: `${width}%`, top: 7, bottom: 7, borderRadius: 4, background: String(color), opacity: 0.65 + index * 0.05 }} />
                ))}
                <div style={{ position: "absolute", left: "42%", top: -3, bottom: -3, width: 2, backgroundColor: COLORS.white, boxShadow: `0 0 10px ${COLORS.white}` }} />
              </div>
            </div>
          </div>
        </BrowserChrome>
      </div>
    </SceneShell>
  );
}
