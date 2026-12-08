import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("GitHub worker relay stays free and continuously staffed on schedule", async () => {
  const workflow = await readFile(
    path.join(root, ".github/workflows/worker-schedule.yml"),
    "utf8",
  );

  assert.match(workflow, /cron: "\*\/5 \* \* \* \*"/);
  assert.match(
    workflow,
    /repository_dispatch:\s+types: \[job-queued\]/,
  );
  assert.match(
    workflow,
    /group: opencontext-worker\s+cancel-in-progress: false/,
  );
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /actions\/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9/);
  assert.match(workflow, /hashFiles\('workers\/processor\/uv\.lock'\)/);
  assert.match(workflow, /uv sync --frozen --extra local/);
  assert.match(workflow, /FRAME_SAMPLING_MODE: hybrid/);
  assert.match(workflow, /ALLOW_PRIVATE_ACTIONS_MINUTES/);
  assert.match(workflow, /visibility.*!=.*public/);
  assert.match(workflow, /CONTINUOUS_RELAY:.*github\.event_name != 'workflow_dispatch'/);
  assert.match(
    workflow,
    /if \[ "\$CONTINUOUS_RELAY" = "1" \]; then\s+uv run --frozen python -m oc_worker\.main --drain-seconds 1140\s+else\s+uv run --frozen python -m oc_worker\.main --drain-seconds 1140 --exit-on-idle/s,
  );
  assert.match(workflow, /needs: guard/);
  assert.match(workflow, /Fast operations checks/);
  assert.match(workflow, /while \[\[ "\$base_url" == \*\/ \]\]; do base_url="\$\{base_url%\/\}"; done/);
});

test("Render worker blueprint keeps the persistent drain contract", async () => {
  const blueprint = loadYaml(
    await readFile(path.join(root, "render.yaml"), "utf8"),
  );
  assert.ok(blueprint && typeof blueprint === "object");
  assert.ok(Array.isArray(blueprint.services));

  const worker = blueprint.services.find(
    (service) => service?.name === "opencontext-worker",
  );
  assert.ok(worker);
  assert.equal(worker.type, "worker");
  assert.equal(worker.runtime, "docker");
  assert.equal(worker.dockerfilePath, "./docker/worker-hosted.Dockerfile");
  assert.equal(worker.maxShutdownDelaySeconds, 180);
  assert.equal(worker.disk?.mountPath, "/models");

  const envKeys = new Set(worker.envVars?.map((entry) => entry.key));
  for (const key of [
    "WORKER_API_URL",
    "WORKER_API_TOKEN",
    "OPENAI_API_KEY",
    "WORKER_JOB_TIMEOUT_SECONDS",
  ]) {
    assert.ok(envKeys.has(key), `render.yaml is missing ${key}`);
  }
  assert.equal(
    worker.envVars.find((entry) => entry.key === "VISION_PROVIDER")?.sync,
    false,
  );
  assert.equal(
    worker.envVars.find((entry) => entry.key === "FRAME_SAMPLING_MODE")?.value,
    "hybrid",
  );
});
