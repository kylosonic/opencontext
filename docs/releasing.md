# Releasing OpenContext

The repository has three publishable package artifacts and three container
images:

- Python distribution `opencontext-video`, including the `opencontext` CLI.
- npm package `@kylosonic/opencontext-schemas`.
- npm package `@kylosonic/opencontext-sdk`.
- GHCR container images `ghcr.io/kylosonic/opencontext-web`,
  `ghcr.io/kylosonic/opencontext-worker`, and
  `ghcr.io/kylosonic/opencontext-worker-cli`.

The repository source is currently `0.1.4` across all npm workspace manifests,
the npm lockfile, the Python package, the `uv.lock` project entry, and the
composite action's default package version. A tag must be `v0.1.4` without
extra text. The release workflow verifies all of those values before building.

The published registry baseline is still `0.1.3` for
`opencontext-video` and `@kylosonic/opencontext-schemas`. The SDK has no
published `0.1.3` artifact. Do not describe the prepared `0.1.4` packages as
published until both protected environments have been approved and
`release-verify` succeeds.

## Protected publishing

`.github/workflows/release.yml` runs on `v*` tags (and can be triggered via
`workflow_dispatch` on a branch as a dry-run build/verify without publishing
packages, pushing container images, or creating a release). Publishing jobs use
GitHub Environments named `pypi` and `npm`. A pushed tag therefore builds and
verifies the release without publishing until an environment is approved
manually, then builds and pushes the GHCR container images and creates the
GitHub Release automatically if absent.

- PyPI uses Trusted Publishing through GitHub OIDC; no PyPI token is stored.
- npm uses Trusted Publishing through GitHub OIDC; no npm publish token is
  stored.

The `0.1.3` artifacts are published. Their trusted publishers are configured as
follows:

1. In PyPI, the Trusted Publisher for `opencontext-video` uses
   owner `kylosonic`, repository `opencontext`, workflow `release.yml`, and
   environment `pypi`.
2. In npm package Settings, connect the trusted publisher
   `kylosonic/opencontext`, workflow `release.yml`, environment `npm`. Allow
   `npm publish` for direct releases; `npm dist-tag` remains disabled.
3. In repository Settings → Environments, add required reviewers to `pypi` and
   `npm`. This is the human approval gate for publishing.

### Onboard the new npm SDK

The new `@kylosonic/opencontext-sdk` package needs a one-time npm onboarding
before trusted publishing can run without a token:

1. From a maintainer workstation with npm 2FA, publish the first SDK version
   using a short-lived granular npm token or npm's interactive login. Do not
   store that token in GitHub, source files, logs, or shell history. The initial
   package must exist before npm exposes package-scoped trusted-publisher
   settings.
2. Open the package settings on npmjs.com, choose **Trusted publishing**, and
   connect GitHub Actions with owner `kylosonic`, repository `opencontext`,
   workflow filename `release.yml`, and environment `npm`.
3. Allow the `npm publish` action for direct releases. Leave `npm dist-tag` and
   other actions disabled unless they receive a separate review.
4. Revoke the temporary granular token, confirm the repository stores no npm
   token, and verify the next version publishes through GitHub OIDC with npm
   provenance.

The release jobs skip a package version that is already present in its
registry, so rerunning a tag remains safe and idempotent.

After the GitHub Release is created, the `release-verify` job installs the exact
PyPI and npm versions, imports the published npm schemas, checks all three GHCR
image manifests, confirms the public GitHub Release, and runs the tagged
composite action with its default package version. A release workflow is not
successful until those post-publication checks pass.

The temporary npm publish and GitHub Actions tokens used during the first
release have been revoked. A tokenless prerelease publish validated the schemas
trusted publisher and generated npm provenance. The published Python and schema
versions install successfully, and `latest` points to `0.1.3` until the
`0.1.4` release is approved.

## Release checklist

1. Update `CHANGELOG.md` and every package, lockfile, action default, and SDK
   schema dependency version.
2. Run the full local verification commands from `CONTRIBUTING.md`.
3. Commit and merge the release changes.
4. Create and push a matching tag, for example `git tag v0.1.4 && git push origin v0.1.4`.
5. Approve the `pypi` and `npm` environments after the verification job passes.
6. Confirm `release-verify` passes. It performs clean registry installs, image,
   GitHub Release, and composite-action checks automatically.
