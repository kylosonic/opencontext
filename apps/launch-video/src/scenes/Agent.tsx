import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FadeIn, Icon, Kicker, SceneShell } from "../lib";
import { EvidenceTag } from "../ProductUI";
import { CLAMP, COLORS, FONT_MONO } from "../theme";

const COMMAND = "opencontext cloud submit checkout-walkthrough.mp4 --detail deep";

export function Agent({ duration }: { duration: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const typed = Math.floor(interpolate(frame, [20, 74], [0, COMMAND.length], CLAMP));
  const terminalIn = spring({ frame: frame - 8, fps, config: { damping: 190, stiffness: 100 } });
  const editorIn = spring({ frame: frame - 76, fps, config: { damping: 190, stiffness: 105 } });
  const copied = interpolate(frame, [142, 154], [0, 1], CLAMP);
  return (
    <SceneShell duration={duration}>
      <div style={{ position: "absolute", left: 126, top: 76 }}>
        <FadeIn delay={0} y={10}><Kicker color={COLORS.cyan}>Agent-ready handoff</Kicker></FadeIn>
        <FadeIn delay={8} y={22} style={{ marginTop: 18 }}>
          <div style={{ fontSize: 73, lineHeight: 1.02, fontWeight: 760, letterSpacing: "-0.06em" }}>Give your agent the whole story.</div>
        </FadeIn>
      </div>
      <FadeIn delay={20} y={14} style={{ position: "absolute", right: 126, top: 126, width: 600, textAlign: "right" }}>
        <div style={{ fontSize: 20, lineHeight: 1.5, color: COLORS.inkMuted }}>Copy the context. Download Markdown or JSON. Or connect through the MCP server.</div>
      </FadeIn>

      <div
        style={{
          position: "absolute",
          left: 126,
          top: 292,
          width: 780,
          height: 560,
          borderRadius: 26,
          border: `1px solid ${COLORS.line}`,
          background: "#0A0C12",
          boxShadow: "0 34px 100px rgba(0,0,0,0.38)",
          overflow: "hidden",
          opacity: terminalIn,
          transform: `translateY(${interpolate(terminalIn, [0, 1], [45, 0])}px)`,
        }}
      >
        <div style={{ height: 54, display: "flex", alignItems: "center", padding: "0 20px", gap: 9, borderBottom: `1px solid ${COLORS.line}` }}>
          {[COLORS.red, COLORS.amber, COLORS.green].map((color) => <span key={color} style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: color, opacity: 0.72 }} />)}
          <span style={{ marginLeft: 13, fontFamily: FONT_MONO, fontSize: 11, color: COLORS.inkFaint }}>developer — zsh</span>
        </div>
        <div style={{ padding: "38px 38px", fontFamily: FONT_MONO, fontSize: 16, lineHeight: 1.8, color: COLORS.inkMuted }}>
          <div><span style={{ color: COLORS.accent }}>➜</span> <span style={{ color: COLORS.inkFaint }}>~/product</span> <span style={{ color: COLORS.ink }}>{COMMAND.slice(0, typed)}</span><span style={{ color: COLORS.accent }}>{frame < 76 && (frame >> 3) % 2 === 0 ? "▋" : ""}</span></div>
          {frame > 78 && (
            <div style={{ marginTop: 24, color: COLORS.inkFaint }}>Uploading checkout-walkthrough.mp4…</div>
          )}
          {frame > 92 && (
            <div style={{ marginTop: 10, color: COLORS.green }}>✓ context.ready · 18 evidence links</div>
          )}
          {frame > 102 && (
            <div style={{ marginTop: 28, color: "#C6CAD4" }}>
              <div># Developer context: checkout-walkthrough.mp4</div>
              <div style={{ marginTop: 8 }}>The user reviews their checking balance, opens Send money,</div>
              <div>and starts a $45 transfer. [00:12]</div>
            </div>
          )}
          {frame > 119 && (
            <div style={{ marginTop: 22, display: "flex", gap: 8 }}>
              <EvidenceTag>Copy context</EvidenceTag>
              <EvidenceTag tone="accent">Markdown</EvidenceTag>
              <EvidenceTag tone="accent">JSON</EvidenceTag>
            </div>
          )}
        </div>
      </div>

      <div
        style={{
          position: "absolute",
          left: 946,
          top: 292,
          width: 848,
          height: 560,
          borderRadius: 26,
          border: `1px solid ${COLORS.line}`,
          background: "linear-gradient(145deg, rgba(25,29,41,0.97), rgba(11,13,19,0.97))",
          boxShadow: "0 34px 100px rgba(0,0,0,0.38)",
          overflow: "hidden",
          opacity: editorIn,
          transform: `translateY(${interpolate(editorIn, [0, 1], [42, 0])}px)`,
        }}
      >
        <div style={{ height: 55, borderBottom: `1px solid ${COLORS.line}`, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 20px" }}>
          <div style={{ display: "flex", gap: 8 }}>
            {['Cursor', 'Claude Code', 'OpenCode'].map((tool, index) => <span key={tool} style={{ padding: "7px 10px", borderRadius: 8, background: index === 0 ? `${COLORS.accent}16` : "rgba(255,255,255,0.025)", border: `1px solid ${index === 0 ? COLORS.accent + '40' : COLORS.line}`, color: index === 0 ? COLORS.accent : COLORS.inkFaint, fontSize: 11 }}>{tool}</span>)}
          </div>
          <span style={{ fontFamily: FONT_MONO, fontSize: 10, color: COLORS.inkFaint }}>agent-workspace</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "190px 1fr", height: "calc(100% - 55px)" }}>
          <div style={{ borderRight: `1px solid ${COLORS.line}`, padding: "20px 15px", color: COLORS.inkFaint, fontFamily: FONT_MONO, fontSize: 10, lineHeight: 2.1 }}>
            <div style={{ color: COLORS.inkMuted, marginBottom: 9 }}>EXPLORER</div>
            <div>src/</div><div>· checkout.tsx</div><div>· transfer.ts</div><div style={{ color: COLORS.accent }}>· context.md</div><div style={{ marginTop: 18 }}>evidence.json</div>
          </div>
          <div style={{ padding: "24px 26px", fontFamily: FONT_MONO, fontSize: 11.5, lineHeight: 1.78, color: "#C8CCD6", background: "rgba(4,5,8,0.22)" }}>
            <div style={{ color: COLORS.accent }}>@context.md</div>
            <div style={{ marginTop: 14 }}>Implement the missing transfer confirmation state.</div>
            <div style={{ marginTop: 14, color: COLORS.inkFaint }}>The source walkthrough shows:</div>
            <div style={{ marginTop: 10 }}>1. Balance card and recent transactions [E0002]</div>
            <div>2. Send money action opens transfer form [E0003]</div>
            <div>3. Recipient and amount are required [E0004]</div>
            <div style={{ marginTop: 16, color: COLORS.amber }}>Inferred interaction:</div>
            <div>User prepares a $45 transfer before review. [E0005]</div>
            <div style={{ marginTop: 25, padding: "16px 17px", borderRadius: 13, background: `${COLORS.accent}12`, border: `1px solid ${COLORS.accent}32` }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, color: COLORS.ink }}><Icon name="spark" size={19} color={COLORS.accent} /> Build plan generated from context</div>
              <div style={{ marginTop: 11, color: COLORS.inkFaint, fontSize: 10 }}>3 components · 2 tests · existing patterns reused</div>
            </div>
          </div>
        </div>
      </div>

      <div style={{ position: "absolute", left: 1240, top: 526, opacity: copied, transform: `scale(${0.9 + copied * 0.1})`, padding: "10px 16px", borderRadius: 999, border: `1px solid ${COLORS.green}40`, background: `${COLORS.green}16`, color: COLORS.green, fontFamily: FONT_MONO, fontSize: 11, boxShadow: `0 10px 30px ${COLORS.green}10` }}>✓ CONTEXT COPIED</div>
      <div style={{ position: "absolute", left: 1460 + Math.sin(frame / 12) * 7, top: 690, opacity: frame < 150 ? 1 : 0, filter: "drop-shadow(0 4px 7px rgba(0,0,0,0.5))" }}>
        <svg width="27" height="37" viewBox="0 0 28 38" fill="none"><path d="M3 2.5v26.8l7.1-6.4 4.8 11 5-2.2-4.9-10.9H25L3 2.5Z" fill="white" stroke="#191B22" strokeWidth="2" strokeLinejoin="round" /></svg>
      </div>
    </SceneShell>
  );
}
