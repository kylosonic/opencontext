import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VULNERABLE_NODE_DIGEST =
  "f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f";

test("web Dockerfiles pin the same patched node:24-bookworm-slim digest", async () => {
  const [webDockerfile, webHostedDockerfile] = await Promise.all([
    readFile(path.join(root, "docker/web.Dockerfile"), "utf8"),
    readFile(path.join(root, "docker/web-hosted.Dockerfile"), "utf8"),
  ]);

  const pattern = /^FROM node:24-bookworm-slim@sha256:([a-f0-9]{64}) AS base$/m;
  const webMatch = webDockerfile.match(pattern);
  const hostedMatch = webHostedDockerfile.match(pattern);

  assert.ok(webMatch, "docker/web.Dockerfile must pin node:24-bookworm-slim by sha256");
  assert.ok(
    hostedMatch,
    "docker/web-hosted.Dockerfile must pin node:24-bookworm-slim by sha256",
  );
  assert.equal(webMatch[1], hostedMatch[1]);
  assert.notEqual(webMatch[1], VULNERABLE_NODE_DIGEST);
});

test("Dependabot Docker updates ignore Python minor and major upgrades", async () => {
  const [dependabotRaw, gpuDockerfile] = await Promise.all([
    readFile(path.join(root, ".github/dependabot.yml"), "utf8"),
    readFile(path.join(root, "docker/worker.gpu.Dockerfile"), "utf8"),
  ]);
  assert.match(gpuDockerfile, /^FROM python:3\.13-slim-bookworm@sha256:/m);
  assert.match(gpuDockerfile, /\bpython3\.13\b/);

  const config = loadYaml(dependabotRaw);
  assert.ok(config && typeof config === "object" && Array.isArray(config.updates));

  const dockerUpdate = config.updates.find(
    (entry) => entry?.["package-ecosystem"] === "docker" && entry?.directory === "/docker",
  );
  assert.ok(dockerUpdate, "dependabot.yml is missing /docker update configuration");
  assert.ok(Array.isArray(dockerUpdate.ignore));

  const findIgnore = (name) =>
    dockerUpdate.ignore.find((entry) => entry?.["dependency-name"] === name);

  const nodeIgnore = findIgnore("node");
  const cudaIgnore = findIgnore("nvidia/cuda");
  const pythonIgnore = findIgnore("python");

  assert.ok(nodeIgnore?.["update-types"]?.includes("version-update:semver-major"));
  assert.ok(cudaIgnore?.["update-types"]?.includes("version-update:semver-major"));
  assert.ok(pythonIgnore?.["update-types"]?.includes("version-update:semver-major"));
  assert.ok(pythonIgnore?.["update-types"]?.includes("version-update:semver-minor"));
});

test("Dependabot pip updates block PyAV 19+ range widening", async () => {
  const config = loadYaml(
    await readFile(path.join(root, ".github/dependabot.yml"), "utf8"),
  );
  assert.ok(config && typeof config === "object" && Array.isArray(config.updates));

  const pipUpdate = config.updates.find(
    (entry) =>
      entry?.["package-ecosystem"] === "pip" && entry?.directory === "/workers/processor",
  );
  assert.ok(pipUpdate, "dependabot.yml is missing /workers/processor pip configuration");
  assert.ok(Array.isArray(pipUpdate.ignore));

  const avIgnore = pipUpdate.ignore.find((entry) => entry?.["dependency-name"] === "av");
  assert.ok(avIgnore, "dependabot.yml pip config must ignore av >= 19.0.0");
  assert.ok(avIgnore.versions?.includes(">= 19.0.0"));
  assert.equal(avIgnore["update-types"], undefined);
});

test("security-audit workflow disables Buildx cache so OS security upgrades always run", async () => {
  const workflow = loadYaml(
    await readFile(path.join(root, ".github/workflows/security-audit.yml"), "utf8"),
  );
  const containerAudit = workflow?.jobs?.["container-audit"];
  assert.ok(containerAudit && Array.isArray(containerAudit.steps));

  const buildStep = containerAudit.steps.find(
    (step) => typeof step?.uses === "string" && step.uses.startsWith("docker/build-push-action@"),
  );
  assert.ok(buildStep, "container-audit job is missing docker/build-push-action step");
  assert.equal(buildStep.with?.["no-cache"], true);
  assert.equal(buildStep.with?.["cache-from"], undefined);
});

test("release workflow cancels superseded non-tag runs and gates publishing on v-tags", async () => {
  const workflow = loadYaml(
    await readFile(path.join(root, ".github/workflows/release.yml"), "utf8"),
  );
  assert.equal(
    workflow?.concurrency?.["cancel-in-progress"],
    "${{ github.ref_type != 'tag' }}",
  );
  for (const jobName of ["python-package", "npm-package"]) {
    assert.equal(
      workflow?.jobs?.[jobName]?.if,
      "github.ref_type == 'tag' && startsWith(github.ref_name, 'v')",
    );
  }
  const containerImages = workflow?.jobs?.["container-images"];
  assert.ok(containerImages && Array.isArray(containerImages.steps));
  const releaseBuildStep = containerImages.steps.find(
    (step) => typeof step?.uses === "string" && step.uses.startsWith("docker/build-push-action@"),
  );
  assert.ok(releaseBuildStep, "container-images job is missing docker/build-push-action step");
  assert.equal(
    releaseBuildStep.with?.["no-cache"],
    "${{ github.ref_type == 'tag' && startsWith(github.ref_name, 'v') }}",
  );
});
