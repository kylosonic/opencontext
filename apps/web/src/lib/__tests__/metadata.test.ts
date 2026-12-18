import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHARE_DESCRIPTION,
  DEFAULT_SHARE_TITLE,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  buildRootMetadata,
  buildSharedJobMetadata,
  resolveMetadataBase,
} from "../metadata";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(dirname, "../../app");

describe("metadata helpers", () => {
  it("prioritizes APP_BASE_URL and normalizes to origin", () => {
    const base = resolveMetadataBase({
      APP_BASE_URL: "https://opencontext-swart.vercel.app/app/jobs?foo=1",
      NEXT_PUBLIC_APP_URL: "https://other.example.com",
      VERCEL_PROJECT_PRODUCTION_URL: "prod.vercel.app",
    });
    expect(base.href).toBe("https://opencontext-swart.vercel.app/");
  });

  it("falls back through NEXT_PUBLIC_APP_URL and Vercel host variables", () => {
    expect(
      resolveMetadataBase({
        NEXT_PUBLIC_APP_URL: "https://app.opencontext.dev",
      }).href,
    ).toBe("https://app.opencontext.dev/");

    expect(
      resolveMetadataBase({
        VERCEL_PROJECT_PRODUCTION_URL: "opencontext-swart.vercel.app",
        VERCEL_URL: "opencontext-preview-123.vercel.app",
      }).href,
    ).toBe("https://opencontext-swart.vercel.app/");

    expect(
      resolveMetadataBase({
        VERCEL_BRANCH_URL: "opencontext-git-feat.vercel.app",
      }).href,
    ).toBe("https://opencontext-git-feat.vercel.app/");

    expect(
      resolveMetadataBase({
        VERCEL_URL: "opencontext-preview-123.vercel.app",
      }).href,
    ).toBe("https://opencontext-preview-123.vercel.app/");
  });

  it("ignores invalid, placeholder, or credential-bearing URLs and falls back safely", () => {
    expect(
      resolveMetadataBase({
        APP_BASE_URL: "change-me",
        NEXT_PUBLIC_APP_URL: "ftp://invalid.example.com",
        VERCEL_PROJECT_PRODUCTION_URL: "https://user:secret@example.com",
      }).href,
    ).toBe("http://localhost:3000/");
  });

  it("builds root OpenGraph and Twitter Card metadata without shadowing child titles", () => {
    const root = buildRootMetadata({
      APP_BASE_URL: "https://opencontext-swart.vercel.app",
    });
    expect(root.metadataBase?.toString()).toBe(
      "https://opencontext-swart.vercel.app/",
    );
    expect(root.applicationName).toBe(SITE_NAME);
    expect(root.title).toBe(SITE_TITLE);
    expect(root.description).toBe(SITE_DESCRIPTION);
    expect(root.openGraph).toEqual({
      type: "website",
      siteName: SITE_NAME,
      locale: "en_US",
      url: "./",
    });
    expect(root.twitter).toEqual({
      card: "summary_large_image",
    });
  });

  it("builds dynamic share metadata without leaking missing-share state", () => {
    expect(buildSharedJobMetadata(null)).toEqual({
      title: DEFAULT_SHARE_TITLE,
      description: DEFAULT_SHARE_DESCRIPTION,
      robots: { index: false, follow: false },
    });

    const sharedVideo = buildSharedJobMetadata({
      displayName: "checkout-flow.mp4",
      sourceKind: "video",
    });
    expect(sharedVideo.title).toBe("checkout-flow.mp4 — OpenContext");
    expect(sharedVideo.description).toContain("video analysis");
    expect(sharedVideo.robots).toEqual({ index: false, follow: false });
  });

  it("ships valid 1200x630 social preview images and app icons", async () => {
    for (const filename of ["opengraph-image.png", "twitter-image.png"]) {
      const info = await sharp(path.join(appDir, filename)).metadata();
      expect(info.format).toBe("png");
      expect(info.width).toBe(1200);
      expect(info.height).toBe(630);
    }

    const appleInfo = await sharp(path.join(appDir, "apple-icon.png")).metadata();
    expect(appleInfo.format).toBe("png");
    expect(appleInfo.width).toBe(180);
    expect(appleInfo.height).toBe(180);

    for (const textFile of [
      "opengraph-image.alt.txt",
      "twitter-image.alt.txt",
      "icon.svg",
    ]) {
      const contents = (await readFile(path.join(appDir, textFile), "utf8")).trim();
      expect(contents.length).toBeGreaterThan(20);
    }
  });
});
