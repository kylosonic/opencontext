import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FadeIn, Icon, Kicker, SceneShell } from "../lib";
import { EvidenceTag, Waveform } from "../ProductUI";
import { CLAMP, COLORS, FONT_MONO } from "../theme";

const STAGES = [
  ["01", "EXTRACT", "Audio + frames"],
  ["02", "TRANSCRIBE", "Speech + time"],
  ["03", "ANALYZE", "Vision + OCR"],
  ["04", "AGGREGATE", "One timeline"],
  ["05", "GENERATE", "Agent context"],
] as const;

export function Pipeline({ duration }: { duration: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const stageProgress = interpolate(frame, [30, 190], [0, 4], CLAMP);
  const lineProgress = interpolate(frame, [25, 185], [0, 1], CLAMP);
  return (
    <SceneShell duration={duration}>
      <div style={{ position: "absolute", left: 126, top: 86 }}>
        <FadeIn delay={0} y={10}><Kicker>Transparent processing</Kicker></FadeIn>
        <FadeIn delay={8} y={22} style={{ marginTop: 20 }}>
          <div style={{ fontSize: 73, lineHeight: 1.02, fontWeight: 760, letterSpacing: "-0.06em" }}>One observable pipeline.</div>
        </FadeIn>
      </div>
      <FadeIn delay={20} y={16} style={{ position: "absolute", right: 126, top: 142, width: 570, textAlign: "right" }}>
        <div style={{ color: COLORS.inkMuted, fontSize: 20, lineHeight: 1.5 }}>Every stage reports its state. Every output stays traceable to its source.</div>
      </FadeIn>

      <div style={{ position: "absolute", left: 164, right: 164, top: 360, height: 180 }}>
        <div style={{ position: "absolute", left: 62, right: 62, top: 42, height: 2, background: "rgba(255,255,255,0.09)" }} />
        <div
          style={{
            position: "absolute",
            left: 62,
            top: 42,
            width: `calc((100% - 124px) * ${lineProgress})`,
            height: 2,
            background: `linear-gradient(90deg, ${COLORS.accentStrong}, ${COLORS.accent}, ${COLORS.cyan})`,
            boxShadow: `0 0 18px ${COLORS.accent}80`,
          }}
        />
        {STAGES.map(([number, label, detail], index) => {
          const start = index === 0 ? 0 : index;
          const active = stageProgress >= start - 0.1;
          const activePulse = active ? 0.7 + Math.sin((frame - 30 - index * 38) / 8) * 0.3 : 0;
          return (
            <div
              key={label}
              style={{
                position: "absolute",
                left: `calc(${(index / 4) * 100}% - ${index === 0 ? 0 : index === 4 ? 124 : 62}px)`,
                width: 124,
                top: 0,
                textAlign: index === 0 ? "left" : index === 4 ? "right" : "center",
              }}
            >
              <div style={{ display: "flex", justifyContent: index === 0 ? "flex-start" : index === 4 ? "flex-end" : "center" }}>
                <div
                  style={{
                    width: 86,
                    height: 86,
                    borderRadius: 999,
                    border: `1px solid ${active ? COLORS.accent : COLORS.lineStrong}`,
                    background: active ? `radial-gradient(circle, ${COLORS.accent}24, ${COLORS.panel} 70%)` : COLORS.panel,
                    boxShadow: active ? `0 0 ${20 + activePulse * 20}px ${COLORS.accent}38` : "none",
                    display: "grid",
                    placeItems: "center",
                    transform: `scale(${active ? 1 + activePulse * 0.035 : 1})`,
                    color: active ? COLORS.ink : COLORS.inkFaint,
                    fontFamily: FONT_MONO,
                    fontSize: 15,
                    fontWeight: 600,
                  }}
                >
                  {active && stageProgress > start + 0.72 ? <Icon name="check" size={30} color={COLORS.green} /> : number}
                </div>
              </div>
              <div style={{ marginTop: 18, fontFamily: FONT_MONO, fontSize: 12, letterSpacing: "0.1em", fontWeight: 600, color: active ? COLORS.ink : COLORS.inkFaint }}>{label}</div>
              <div style={{ marginTop: 6, fontSize: 12, color: COLORS.inkFaint }}>{detail}</div>
            </div>
          );
        })}
      </div>

      <OverviewCards frame={frame} fps={fps} />

      <FadeIn delay={170} y={18} style={{ position: "absolute", left: 0, right: 0, bottom: 88, display: "flex", justifyContent: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "16px 22px", borderRadius: 999, border: `1px solid ${COLORS.line}`, background: "rgba(15,18,25,0.88)", boxShadow: "0 18px 50px rgba(0,0,0,0.28)" }}>
          <span style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: COLORS.green, boxShadow: `0 0 12px ${COLORS.green}` }} />
          <span style={{ fontFamily: FONT_MONO, fontSize: 13, letterSpacing: "0.08em", color: COLORS.inkMuted }}>YOU CAN TRUST WHAT YOU CAN INSPECT</span>
        </div>
      </FadeIn>
    </SceneShell>
  );
}

function OverviewCards({ frame, fps }: { frame: number; fps: number }) {
  const cards = [
    { delay: 46, title: "Speech, aligned", body: "Timestamped transcript, ready for evidence links.", visual: "audio" },
    { delay: 82, title: "Frames, understood", body: "Visual structure, interaction, and visible text.", visual: "frames" },
    { delay: 118, title: "Evidence, connected", body: "One source ledger behind every generated claim.", visual: "evidence" },
  ] as const;
  return (
    <div style={{ position: "absolute", left: 126, right: 126, top: 660, display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 18 }}>
      {cards.map((card, index) => {
        const progress = spring({ frame: frame - card.delay, fps, config: { damping: 190, stiffness: 100 } });
        return (
          <div
            key={card.title}
            style={{
              height: 240,
              borderRadius: 22,
              border: `1px solid ${COLORS.line}`,
              background: "linear-gradient(150deg, rgba(22,26,37,0.95), rgba(12,14,20,0.94))",
              padding: "24px 26px",
              opacity: progress,
              transform: `translateY(${interpolate(progress, [0, 1], [34, 0])}px) scale(${0.97 + progress * 0.03})`,
              overflow: "hidden",
              position: "relative",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: "-0.025em" }}>{card.title}</div>
                <div style={{ marginTop: 7, color: COLORS.inkFaint, fontSize: 13 }}>{card.body}</div>
              </div>
              <div style={{ width: 33, height: 33, borderRadius: 10, border: `1px solid ${COLORS.line}`, display: "grid", placeItems: "center", fontFamily: FONT_MONO, fontSize: 10, color: COLORS.inkFaint }}>0{index + 1}</div>
            </div>
            {card.visual === "audio" && <div style={{ marginTop: 38 }}><Waveform width={460} height={82} /></div>}
            {card.visual === "frames" && (
              <div style={{ marginTop: 34, display: "flex", alignItems: "center", gap: 10 }}>
                {[0, 1, 2].map((item) => (
                  <div key={item} style={{ flex: 1, height: 88, borderRadius: 12, border: `1px solid ${item === 1 ? COLORS.accent + "50" : COLORS.line}`, background: item === 1 ? `${COLORS.accent}12` : "rgba(255,255,255,0.022)", padding: 9 }}>
                    <div style={{ height: 43, borderRadius: 7, background: "linear-gradient(145deg, #EDF0F7, #CFD5E4)" }} />
                    <div style={{ marginTop: 8, height: 5, width: item === 1 ? "76%" : "55%", borderRadius: 99, backgroundColor: item === 1 ? COLORS.accent : "rgba(255,255,255,0.12)" }} />
                    <div style={{ marginTop: 5, height: 4, width: "42%", borderRadius: 99, backgroundColor: "rgba(255,255,255,0.08)" }} />
                  </div>
                ))}
              </div>
            )}
            {card.visual === "evidence" && (
              <div style={{ marginTop: 30, display: "grid", gap: 8 }}>
                {[["E0001", "00:01"], ["E0002", "00:04"], ["E0003", "00:12"]].map(([id, time], item) => (
                  <div key={id} style={{ display: "flex", alignItems: "center", gap: 11, padding: "8px 10px", borderRadius: 10, border: `1px solid ${COLORS.line}`, background: "rgba(255,255,255,0.018)" }}>
                    <EvidenceTag>{item === 1 ? "observed" : id}</EvidenceTag>
                    <div style={{ flex: 1, height: 6, borderRadius: 99, background: "rgba(255,255,255,0.08)" }} />
                    <span style={{ color: COLORS.inkFaint, fontFamily: FONT_MONO, fontSize: 11 }}>{time}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
