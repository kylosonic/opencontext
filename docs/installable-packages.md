# Installable Packages

The currently published `0.1.3` line contains the Python worker/CLI and npm
schemas. The repository prepares `0.1.4`, which also contains the npm SDK.
Install only versions that the release workflow has reported as published; do
not pin the SDK to `0.1.3`, which does not exist in the registry.

## Python CLI

```bash
python -m pip install "opencontext-video[local]==0.1.3"
opencontext analyze video.mp4 --out context.md --json context.json
```

The same command works with `--offline`, which labels its deterministic fixture
transcription and vision output instead of claiming real inference.

Install the optional agent integration:

```bash
python -m pip install "opencontext-video[agent]==0.1.3"
opencontext-mcp
```

The MCP server exposes `analyze_media`, `analyze_video`, `analyze_image`,
`implementation_brief`, and `context_evidence`. See
[agent-integration.md](agent-integration.md).

## Ephemeral `uv` CLI

`uvx` can run an exact release without a persistent Python environment:

```bash
uvx --from "opencontext-video[local]==0.1.3" opencontext --version
uvx --from "opencontext-video[local]==0.1.3" opencontext analyze media.mp4 \
  --out context.md --json context.json
```

## GitHub Actions

Use the root composite action to analyze repository-local media and publish an
implementation brief:

```yaml
- uses: kylosonic/opencontext@v0.1.3
  with:
    media: .artifacts/walkthrough.mp4
    repository: .
    output-dir: .artifacts/opencontext
    offline: "true"
```

See [agent integration](agent-integration.md) for outputs, validation, and
remote-provider opt-in details.

## npm schemas

```bash
npm install @kylosonic/opencontext-schemas@0.1.3
```

The tarball includes compiled ESM JavaScript, declarations, source maps, the
README, and the MIT license.

## npm SDK

The SDK source is complete in `0.1.4`. After the protected `v0.1.4` release
workflow publishes it, install the exact release version:

```bash
npm install @kylosonic/opencontext-sdk@0.1.4
```

Until that release is visible on npm, use the checked-out source package from
`packages/sdk` rather than installing a nonexistent `0.1.3` artifact.

The fetch-based client supports URL imports, direct and multipart uploads, job
waiting over SSE with polling fallback, and Markdown/JSON exports. Create a
personal key at `/app/usage` or a workspace key from `/app/teams`, then set
`OPENCONTEXT_API_KEY` in CI.

```bash
opencontext cloud submit video.mp4 \
  --api-key "$OPENCONTEXT_API_KEY" --wait
```
