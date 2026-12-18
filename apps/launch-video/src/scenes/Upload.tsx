import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FadeIn, Icon, Kicker, SceneShell } from "../lib";
import { BrowserChrome } from "../ProductUI";
import { CLAMP, COLORS, FONT_MONO } from "../theme";

export function Upload({ duration }: { duration: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const windowIn = spring({ frame: frame - 8, fps, config: { damping: 200, stiffness: 95 } });
  const fileIn = spring({ frame: frame - 42, fps, config: { damping: 180, stiffness: 110 } });
  const click = interpolate(frame, [88, 96], [0, 1], CLAMP);
  const progress = interpolate(frame, [105, 190], [0, 100], CLAMP);
  const pulse = 0.5 + Math.sin(frame / 9) * 0.5;
  const cursorX = interpolate(frame, [0, 88, 96, 150], [1650, 1515, 1515, 1570], CLAMP);
  const cursorY = interpolate(frame, [0, 72, 88, 150], [810, 672, 672, 760], CLAMP);
  return (
    <SceneShell duration={duration}>
      <div style={{ position: "absolute", left: 120, top: 84 }}>
        <FadeIn delay={0} y={10}>
          <Kicker>Analyze anything</Kicker>
        </FadeIn>
        <FadeIn delay={10} y={20} style={{ marginTop: 22 }}>
          <div style={{ fontSize: 70, lineHeight: 1.02, fontWeight: 750, letterSpacing: "-0.058em" }}>
            Drop in the evidence.
          </div>
        </FadeIn>
      </div>
      <FadeIn delay={18} y={16} style={{ position: "absolute", right: 124, top: 124, maxWidth: 620 }}>
        <div style={{ fontSize: 21, color: COLORS.inkMuted, lineHeight: 1.5, textAlign: "right" }}>
          Upload a file, import a URL, or record your screen.
          <br />Choose the depth. OpenContext does the rest.
        </div>
      </FadeIn>

      <div
        style={{
          position: "absolute",
          left: 255,
          top: 250,
          width: 1410,
          opacity: windowIn,
          transform: `translateY(${interpolate(windowIn, [0, 1], [54, 0])}px) scale(${interpolate(windowIn, [0, 1], [0.97, 1])}) perspective(1600px) rotateX(${interpolate(windowIn, [0, 1], [3, 0])}deg)`,
        }}
      >
        <BrowserChrome title="opencontext.app / new-analysis">
          <div style={{ display: "grid", gridTemplateColumns: "1.5fr 0.8fr", minHeight: 685 }}>
            <div style={{ padding: "34px 38px 34px 42px", borderRight: `1px solid ${COLORS.line}` }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <div style={{ fontSize: 24, fontWeight: 720, letterSpacing: "-0.03em" }}>New analysis</div>
                  <div style={{ color: COLORS.inkFaint, marginTop: 6, fontSize: 13 }}>Media → structured, evidence-linked context</div>
                </div>
                <div style={{ display: "flex", gap: 10 }}>
                  <div style={{ padding: "9px 13px", borderRadius: 9, border: `1px solid ${COLORS.accent}40`, background: `${COLORS.accent}13`, color: COLORS.accent, fontFamily: FONT_MONO, fontSize: 11 }}>UPLOAD</div>
                  <div style={{ padding: "9px 13px", borderRadius: 9, border: `1px solid ${COLORS.line}`, color: COLORS.inkFaint, fontFamily: FONT_MONO, fontSize: 11 }}>URL</div>
                  <div style={{ padding: "9px 13px", borderRadius: 9, border: `1px solid ${COLORS.line}`, color: COLORS.inkFaint, fontFamily: FONT_MONO, fontSize: 11 }}>RECORD</div>
                </div>
              </div>

              <div
                style={{
                  marginTop: 30,
                  height: 310,
                  borderRadius: 20,
                  border: `1.5px dashed ${fileIn > 0.4 ? COLORS.accent : COLORS.lineStrong}`,
                  background:
                    "radial-gradient(circle at 50% 20%, rgba(123,147,255,0.10), transparent 48%), rgba(255,255,255,0.016)",
                  display: "grid",
                  placeItems: "center",
                  position: "relative",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    position: "absolute",
                    width: 520,
                    height: 520,
                    borderRadius: "50%",
                    border: `1px solid ${COLORS.accent}12`,
                    transform: `scale(${0.82 + pulse * 0.04})`,
                  }}
                />
                <div style={{ textAlign: "center", opacity: 1 - fileIn * 0.82, transform: `translateY(${-fileIn * 18}px)` }}>
                  <div
                    style={{
                      width: 76,
                      height: 76,
                      borderRadius: 22,
                      margin: "0 auto",
                      display: "grid",
                      placeItems: "center",
                      background: `${COLORS.accent}15`,
                      border: `1px solid ${COLORS.accent}35`,
                      boxShadow: `0 0 45px ${COLORS.accent}15`,
                    }}
                  >
                    <Icon name="video" size={38} color={COLORS.accent} />
                  </div>
                  <div style={{ marginTop: 20, fontSize: 20, fontWeight: 680 }}>Drag media here</div>
                  <div style={{ marginTop: 7, fontSize: 14, color: COLORS.inkFaint }}>MP4, MOV, MP3, WAV, PNG, JPG, WebP, or PDF</div>
                </div>

                <div
                  style={{
                    position: "absolute",
                    left: 58,
                    right: 58,
                    top: 68,
                    height: 168,
                    padding: "22px 24px",
                    borderRadius: 18,
                    background: "linear-gradient(145deg, rgba(25,30,43,0.98), rgba(15,18,26,0.98))",
                    border: `1px solid ${COLORS.accent}38`,
                    boxShadow: "0 24px 60px rgba(0,0,0,0.4)",
                    opacity: fileIn,
                    transform: `translateY(${interpolate(fileIn, [0, 1], [28, 0])}px) scale(${interpolate(fileIn, [0, 1], [0.94, 1])})`,
                    display: "flex",
                    alignItems: "center",
                    gap: 20,
                  }}
                >
                  <div style={{ width: 74, height: 92, borderRadius: 13, background: "linear-gradient(145deg, #425FD7, #233987)", display: "grid", placeItems: "center", boxShadow: "0 12px 30px rgba(46,73,201,0.35)" }}>
                    <Icon name="video" size={32} color="white" />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 20, fontWeight: 700 }}>checkout-walkthrough.mp4</div>
                    <div style={{ marginTop: 7, color: COLORS.inkFaint, fontSize: 13 }}>38.4 MB · 02:18 · video/mp4</div>
                    <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 9, color: COLORS.green, fontSize: 12, fontFamily: FONT_MONO }}>
                      <span style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: COLORS.green, boxShadow: `0 0 9px ${COLORS.green}` }} />
                      READY TO ANALYZE
                    </div>
                  </div>
                  <div style={{ color: COLORS.inkFaint, fontSize: 20 }}>×</div>
                </div>
              </div>

              <div style={{ marginTop: 22, display: "flex", gap: 12 }}>
                {['Video', 'Audio', 'Images', 'PDF'].map((label, index) => (
                  <div key={label} style={{ flex: 1, padding: "13px 15px", borderRadius: 12, border: `1px solid ${index === 0 ? COLORS.accent + '38' : COLORS.line}`, background: index === 0 ? `${COLORS.accent}10` : 'rgba(255,255,255,0.015)', color: index === 0 ? COLORS.ink : COLORS.inkFaint, fontSize: 13, display: "flex", alignItems: "center", gap: 9 }}>
                    <Icon name={index === 0 ? 'video' : index === 1 ? 'audio' : index === 2 ? 'image' : 'pdf'} size={18} color={index === 0 ? COLORS.accent : COLORS.inkFaint} />
                    {label}
                  </div>
                ))}
              </div>
            </div>

            <div style={{ padding: "38px 36px", display: "flex", flexDirection: "column" }}>
              <div style={{ fontFamily: FONT_MONO, fontSize: 11, color: COLORS.inkFaint, letterSpacing: "0.12em" }}>ANALYSIS SETTINGS</div>
              <div style={{ marginTop: 22, fontSize: 16, fontWeight: 680 }}>Context depth</div>
              {[
                ['Fast', 'Core moments', false],
                ['Medium', 'Balanced detail', true],
                ['Deep', 'Maximum evidence', false],
              ].map(([label, detail, selected]) => (
                <div key={String(label)} style={{ marginTop: 11, padding: "14px 15px", borderRadius: 13, border: `1px solid ${selected ? COLORS.accent + '50' : COLORS.line}`, background: selected ? `${COLORS.accent}10` : 'rgba(255,255,255,0.012)', display: 'flex', alignItems: 'center', gap: 13 }}>
                  <span style={{ width: 18, height: 18, borderRadius: 999, border: `1px solid ${selected ? COLORS.accent : COLORS.lineStrong}`, display: 'grid', placeItems: 'center' }}>
                    {selected && <span style={{ width: 8, height: 8, borderRadius: 999, background: COLORS.accent, boxShadow: `0 0 8px ${COLORS.accent}` }} />}
                  </span>
                  <span><div style={{ fontSize: 13, fontWeight: 650 }}>{label}</div><div style={{ marginTop: 3, fontSize: 11, color: COLORS.inkFaint }}>{detail}</div></span>
                </div>
              ))}
              <div style={{ marginTop: 28, fontSize: 16, fontWeight: 680 }}>Workspace</div>
              <div style={{ marginTop: 11, padding: "14px 15px", borderRadius: 13, border: `1px solid ${COLORS.line}`, display: 'flex', justifyContent: 'space-between', color: COLORS.inkMuted, fontSize: 13 }}>
                <span>Personal workspace</span><span>⌄</span>
              </div>
              <div style={{ flex: 1 }} />
              <div style={{ padding: "13px 14px", borderRadius: 12, background: "rgba(123,147,255,0.07)", border: `1px solid ${COLORS.accent}20`, color: COLORS.inkMuted, fontSize: 12, lineHeight: 1.45 }}>
                Speech, visual structure, OCR, and evidence links will be extracted into one developer handoff.
              </div>
              <div
                style={{
                  marginTop: 18,
                  height: 58,
                  borderRadius: 12,
                  background: `linear-gradient(135deg, ${COLORS.accent}, ${COLORS.accentStrong})`,
                  color: COLORS.white,
                  display: "grid",
                  placeItems: "center",
                  fontWeight: 700,
                  fontSize: 16,
                  boxShadow: `0 18px 40px ${COLORS.accentStrong}35, 0 0 0 ${click * 8}px ${COLORS.accent}${click > 0 ? "12" : "00"}`,
                  transform: `scale(${1 - click * 0.025})`,
                }}
              >
                {progress > 0 ? `Analyzing ${Math.round(progress)}%` : 'Analyze media'}
              </div>
              <div style={{ height: 4, borderRadius: 99, background: 'rgba(255,255,255,0.06)', marginTop: 13, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${progress}%`, borderRadius: 99, background: COLORS.accent, boxShadow: `0 0 12px ${COLORS.accent}` }} />
              </div>
            </div>
          </div>
        </BrowserChrome>
      </div>

      <div style={{ position: "absolute", left: cursorX, top: cursorY, opacity: frame < 160 ? 1 : 0, filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.45))" }}>
        <svg width="28" height="38" viewBox="0 0 28 38" fill="none"><path d="M3 2.5v26.8l7.1-6.4 4.8 11 5-2.2-4.9-10.9H25L3 2.5Z" fill="white" stroke="#191B22" strokeWidth="2" strokeLinejoin="round" /></svg>
      </div>
    </SceneShell>
  );
}
