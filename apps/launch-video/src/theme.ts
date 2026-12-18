export const COLORS = {
  bg: "#07080C",
  bgSoft: "#0B0D13",
  panel: "#11141C",
  panelRaised: "#171B25",
  panelLight: "#F4F5F8",
  ink: "#F6F7FB",
  inkMuted: "#A4A8B4",
  inkFaint: "#717786",
  darkInk: "#171923",
  darkMuted: "#5B6070",
  line: "rgba(255,255,255,0.10)",
  lineStrong: "rgba(255,255,255,0.18)",
  accent: "#7B93FF",
  accentStrong: "#4665F2",
  accentDeep: "#2E49C9",
  cyan: "#66D9EF",
  green: "#46D39A",
  amber: "#FFC857",
  red: "#FF7B8B",
  white: "#FFFFFF",
} as const;

export const FONT_SANS =
  "'Inter Variable', Inter, system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
export const FONT_MONO =
  "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

export const VIDEO = {
  width: 1920,
  height: 1080,
  fps: 30,
} as const;

export const CLAMP = {
  extrapolateLeft: "clamp",
  extrapolateRight: "clamp",
} as const;
