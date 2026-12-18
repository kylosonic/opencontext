# OpenContext launch video

The OpenContext launch film is a reproducible Remotion composition. It uses the
same cobalt accent, dark developer-tool palette, mono evidence labels, product
flows, and evidence-first language as the web app.

## Preview

```bash
npm run video:preview
```

## Render

```bash
npm run video:render
```

The final MP4 is written to
`apps/launch-video/out/opencontext-launch.mp4`.

The master is 1920×1080 at 30 fps and runs for 62 seconds. Its 48 kHz stereo
score is mastered to approximately −14.8 LUFS integrated with a −1.2 dBFS true
peak. The MP4 uses H.264/AAC, `yuv420p`, and a fast-start index for web playback.
Rendered output stays under `out/` and is intentionally not committed; the
committed composition and score make the film reproducible.

## Structure

- `src/scenes/Introduction.tsx` — product promise
- `src/scenes/Problem.tsx` — the text-only model visual gap
- `src/scenes/Upload.tsx` — media upload and analysis depth
- `src/scenes/Pipeline.tsx` — observable processing stages
- `src/scenes/Results.tsx` — transcript, visual, timeline, and agent context
- `src/scenes/Evidence.tsx` — source-linked claims and certainty states
- `src/scenes/Agent.tsx` — CLI, copy/export, and MCP handoff
- `src/scenes/Platform.tsx` — supported media and deployment posture
- `src/scenes/Finale.tsx` — launch lockup and call to action

The soundtrack is generated procedurally from `scripts/generate-score.py`, so the
repository does not depend on a stock-music service or external media license.
Run `npm run video:score` after changing its timing or arrangement.

Remotion is consumed under its own project license. Confirm that license remains
appropriate for the organization distributing the final film.
