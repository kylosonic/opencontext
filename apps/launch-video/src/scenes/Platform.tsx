import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FadeIn, Icon, Kicker, SceneShell } from "../lib";
import { CLAMP, COLORS, FONT_MONO } from "../theme";

const MEDIA = [
  { kind: "video", label: "VIDEO", body: "Recordings, demos, and walkthroughs", color: COLORS.accent },
  { kind: "audio", label: "AUDIO", body: "Calls, voice notes, and interviews", color: COLORS.cyan },
  { kind: "image", label: "IMAGES", body: "UI references and image sets", color: COLORS.amber },
  { kind: "pdf", label: "PDF", body: "Specs, reports, and document sets", color: COLORS.green },
] as const;

export function Platform({ duration }: { duration: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const orbit = interpolate(frame, [0, duration], [0, 65], CLAMP);
  return (
    <SceneShell duration={duration}>
      <div style={{ position: "absolute", left: 0, right: 0, top: 82, textAlign: "center" }}>
        <FadeIn delay={0} y={10}><Kicker style={{ justifyContent: "center" }}>One context layer</Kicker></FadeIn>
        <FadeIn delay={8} y={22} style={{ marginTop: 18 }}>
          <div style={{ fontSize: 74, fontWeight: 760, lineHeight: 1.02, letterSpacing: "-0.06em" }}>Every kind of media. One useful handoff.</div>
        </FadeIn>
      </div>

      <div style={{ position: "absolute", left: 183, right: 183, top: 320, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 18 }}>
        {MEDIA.map((media, index) => {
          const progress = spring({ frame: frame - 22 - index * 6, fps, config: { damping: 190, stiffness: 100 } });
          return (
            <div
              key={media.label}
              style={{
                height: 325,
                borderRadius: 25,
                border: `1px solid ${COLORS.line}`,
                background: `radial-gradient(circle at 50% 34%, ${media.color}13, transparent 42%), linear-gradient(155deg, rgba(23,27,38,0.95), rgba(11,13,20,0.96))`,
                opacity: progress,
                transform: `translateY(${interpolate(progress, [0, 1], [42, 0])}px) scale(${0.96 + progress * 0.04})`,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                textAlign: "center",
                position: "relative",
                overflow: "hidden",
                boxShadow: "0 26px 70px rgba(0,0,0,0.24)",
              }}
            >
              <div style={{ position: "absolute", width: 250, height: 250, borderRadius: "50%", border: `1px solid ${media.color}12`, transform: `translateY(36px) rotate(${orbit + index * 18}deg)` }} />
              <div style={{ width: 86, height: 86, borderRadius: 25, display: "grid", placeItems: "center", border: `1px solid ${media.color}44`, background: `${media.color}14`, boxShadow: `0 18px 50px ${media.color}12` }}>
                <Icon name={media.kind} size={41} color={media.color} />
              </div>
              <div style={{ marginTop: 26, fontFamily: FONT_MONO, fontSize: 14, fontWeight: 600, letterSpacing: "0.12em", color: media.color }}>{media.label}</div>
              <div style={{ marginTop: 10, width: 210, fontSize: 15, lineHeight: 1.45, color: COLORS.inkMuted }}>{media.body}</div>
            </div>
          );
        })}
      </div>

      <FadeIn delay={72} y={20} style={{ position: "absolute", left: 185, right: 185, top: 690 }}>
        <div style={{ height: 1, background: `linear-gradient(90deg, transparent, ${COLORS.lineStrong}, transparent)` }} />
        <div style={{ marginTop: 30, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          {[
            ["LOCAL MODELS", "Keep analysis on your machine"],
            ["ANY PROVIDER", "OpenAI-compatible adapters"],
            ["TEAMS + API", "Workspaces, keys, and webhooks"],
            ["MIT LICENSED", "Built in the open"],
          ].map(([title, body], index) => (
            <div key={title} style={{ width: 335, display: "flex", gap: 14, alignItems: "flex-start" }}>
              <div style={{ width: 30, height: 30, borderRadius: 9, display: "grid", placeItems: "center", border: `1px solid ${index === 3 ? COLORS.green + "40" : COLORS.line}`, background: index === 3 ? `${COLORS.green}10` : "rgba(255,255,255,0.02)", color: index === 3 ? COLORS.green : COLORS.accent, fontFamily: FONT_MONO, fontSize: 10 }}>0{index + 1}</div>
              <div><div style={{ fontFamily: FONT_MONO, fontSize: 11, letterSpacing: "0.1em", color: COLORS.ink }}>{title}</div><div style={{ marginTop: 6, fontSize: 12, color: COLORS.inkFaint, lineHeight: 1.4 }}>{body}</div></div>
            </div>
          ))}
        </div>
      </FadeIn>

      <FadeIn delay={105} y={16} style={{ position: "absolute", left: 0, right: 0, bottom: 78, textAlign: "center" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 14, padding: "14px 20px", borderRadius: 999, border: `1px solid ${COLORS.accent}30`, background: `${COLORS.accent}0B`, color: COLORS.inkMuted, fontSize: 15 }}>
          <Icon name="spark" size={18} color={COLORS.accent} />
          <span><span style={{ color: COLORS.ink, fontWeight: 650 }}>MCP server included.</span> Give compatible agents direct local access.</span>
        </div>
      </FadeIn>
    </SceneShell>
  );
}
