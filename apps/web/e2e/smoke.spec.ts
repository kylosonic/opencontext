import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

async function signIn(page: Page, callbackUrl = "/app/new"): Promise<void> {
  await page.goto(`/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  await page.getByRole("button", { name: "Continue as local user" }).click();
  await expect(page).toHaveURL(new RegExp(callbackUrl.replaceAll("/", "\\/")));
}

test("landing page exposes OpenGraph and Twitter Card preview metadata and assets", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);

  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    /OpenContext/,
  );
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
    "content",
    /structured context/i,
  );
  await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute(
    "content",
    "1200",
  );
  await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute(
    "content",
    "630",
  );
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
    "content",
    "summary_large_image",
  );

  const ogImageUrl = await page
    .locator('meta[property="og:image"]')
    .getAttribute("content");
  expect(ogImageUrl).toBeTruthy();
  const imageResponse = await page.request.get(new URL(ogImageUrl!).pathname);
  expect(imageResponse.status()).toBe(200);
  expect(imageResponse.headers()["content-type"]).toContain("image/png");
});

test("sign-in routes expose restrictive browser policy headers", async ({ page }) => {
  const response = await page.goto("/auth/signin");
  expect(response?.status()).toBe(200);
  const csp = response?.headers()["content-security-policy"] ?? "";
  const permissions = response?.headers()["permissions-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("form-action 'self'");
  expect(permissions).toContain("microphone=(self)");
  expect(permissions).toContain("display-capture=(self)");
  expect(permissions).toContain("camera=()");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("upload UI completes against the real browser upload contract", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/uploads**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/uploads") {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          uploadId: "playwright-upload",
          url: "/api/uploads/playwright-upload/body",
          headers: { "Content-Type": "image/png" },
        }),
      });
      return;
    }
    if (url.pathname.endsWith("/body")) {
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    if (url.pathname.endsWith("/complete")) {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: "playwright-job" }),
      });
      return;
    }
    await route.fulfill({ status: 404, body: "" });
  });
  await page.route("**/app/jobs/playwright-job**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Playwright job</title><main>Job created</main>",
    });
  });

  await page.locator('input[type="file"]').setInputFiles({
    name: "screen.png",
    mimeType: "image/png",
    buffer: ONE_PIXEL_PNG,
  });
  await expect(page.getByText("screen.png")).toBeVisible();
  await page.getByRole("button", { name: "Analyze image" }).click();
  await expect(page.getByText("Job created — opening its page…" )).toBeVisible();
});

test("active jobs connect to live events without polling first", async ({ page }) => {
  await signIn(page);
  const image = readFileSync(
    path.resolve(process.cwd(), "../../docs/assets/real-vision-checkout.png"),
  );
  const intentResponse = await page.request.post("/api/uploads", {
    headers: { Origin: "http://127.0.0.1:3100" },
    data: {
      filename: "playwright-live.png",
      sizeBytes: image.byteLength,
      mime: "image/png",
      detailLevel: "MEDIUM",
    },
  });
  expect(intentResponse.status()).toBe(201);
  const intent = (await intentResponse.json()) as {
    uploadId: string;
    url: string;
    headers: Record<string, string>;
  };
  const putResponse = await page.request.put(intent.url, {
    headers: {
      ...intent.headers,
      Origin: "http://127.0.0.1:3100",
      "Sec-Fetch-Site": "same-origin",
    },
    data: image,
  });
  expect(putResponse.status(), await putResponse.text()).toBe(204);
  const completeResponse = await page.request.post(
    `/api/uploads/${encodeURIComponent(intent.uploadId)}/complete`,
    { headers: { Origin: "http://127.0.0.1:3100" } },
  );
  expect(completeResponse.status()).toBe(201);
  const job = (await completeResponse.json()) as { id: string };

  const eventRequest = page.waitForRequest(`**/api/jobs/${job.id}/events`);
  await page.route(`**/api/jobs/${job.id}/events`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers: { "Cache-Control": "no-cache" },
      body: ": keepalive\n\n",
    });
  });
  await page.goto(`/app/jobs/${job.id}`);
  await expect(page.getByRole("heading", { name: "playwright-live.png" })).toBeVisible();
  await eventRequest;
});

test("search results deep-link to the matching media timestamp", async ({ page }) => {
  await signIn(page, "/app/search");
  await page.route("**/api/search?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hits: [
          {
            jobId: "search-job",
            jobDisplayName: "checkout.webm",
            workspaceId: null,
            workspaceName: null,
            jobStatus: "COMPLETED",
            sourceType: "transcript",
            evidenceId: "E0001",
            timestampSec: 12.5,
            snippet: "Open the checkout panel",
            certainty: "OBSERVED",
            createdAt: "2026-12-08T00:00:00.000Z",
          },
        ],
        nextCursor: null,
      }),
    });
  });

  await page.getByRole("searchbox", { name: "Search evidence" }).fill("checkout");
  const link = page.getByRole("link", { name: "Open evidence at timestamp →" });
  await expect(link).toHaveAttribute("href", "/app/jobs/search-job?t=12.5");

  await page.goto("/app/new");
  await page.getByRole("tab", { name: "Record screen" }).click();
  await expect(page.getByText(/Record|screen/i).first()).toBeVisible();
});
