import type { Metadata } from "next";
import { isConfiguredValue, type EnvRecord } from "@opencontext/config";
import type { SourceKind } from "@kylosonic/opencontext-schemas";

export const SITE_NAME = "OpenContext";
export const SITE_TITLE =
  "OpenContext — Give text-only AI agents eyes and ears";
export const SITE_DESCRIPTION =
  "OpenContext converts videos, audio recordings, images, and PDFs into structured context that text-only LLMs and coding agents can understand.";

export const DEFAULT_SHARE_TITLE = "Shared context — OpenContext";
export const DEFAULT_SHARE_DESCRIPTION =
  "A read-only OpenContext analysis shared by its owner.";

const FALLBACK_METADATA_ORIGIN = "http://localhost:3000";

function parseOriginUrl(
  raw: string | undefined,
  allowBareHostname = false,
): URL | null {
  if (!isConfiguredValue(raw)) {
    return null;
  }
  const trimmed = raw!.trim();
  const candidate =
    allowBareHostname && !trimmed.includes("://")
      ? `https://${trimmed}`
      : trimmed;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return new URL(parsed.origin);
  } catch {
    return null;
  }
}

/**
 * Resolve the canonical deployment origin used by Next.js to turn relative
 * OpenGraph, Twitter Card, and icon paths into absolute crawler-fetchable URLs.
 */
export function resolveMetadataBase(env: EnvRecord = process.env): URL {
  const candidates: Array<[string | undefined, boolean]> = [
    [env.APP_BASE_URL, false],
    [env.NEXT_PUBLIC_APP_URL, false],
    [env.VERCEL_PROJECT_PRODUCTION_URL, true],
    [env.VERCEL_BRANCH_URL, true],
    [env.VERCEL_URL, true],
  ];

  for (const [value, allowBareHostname] of candidates) {
    const parsed = parseOriginUrl(value, allowBareHostname);
    if (parsed) {
      return parsed;
    }
  }

  return new URL(FALLBACK_METADATA_ORIGIN);
}

/**
 * Root App Router metadata shared across public pages. Title and description
 * are intentionally omitted from `openGraph` and `twitter` so Next.js inherits
 * each route's own title and description while keeping the root preview image.
 */
export function buildRootMetadata(env: EnvRecord = process.env): Metadata {
  return {
    metadataBase: resolveMetadataBase(env),
    applicationName: SITE_NAME,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_US",
      url: "./",
    },
    twitter: {
      card: "summary_large_image",
    },
  };
}

const SHARE_DESCRIPTION_BY_KIND: Record<SourceKind, string> = {
  video:
    "Read-only OpenContext video analysis with timestamped transcript, visual observations, OCR, and evidence links.",
  audio:
    "Read-only OpenContext audio analysis with timestamped speech transcript and evidence-linked developer context.",
  image:
    "Read-only OpenContext visual analysis with UI observations, OCR text, and evidence-linked developer context.",
  pdf: "Read-only OpenContext PDF analysis with page-linked observations, extracted text, and developer context.",
};

export function buildSharedJobMetadata(
  job: { displayName: string; sourceKind?: SourceKind | null } | null,
): Metadata {
  if (!job) {
    return {
      title: DEFAULT_SHARE_TITLE,
      description: DEFAULT_SHARE_DESCRIPTION,
      robots: { index: false, follow: false },
    };
  }

  const cleanName = job.displayName.trim();
  const title = cleanName
    ? `${cleanName} — ${SITE_NAME}`
    : DEFAULT_SHARE_TITLE;
  const description = job.sourceKind
    ? SHARE_DESCRIPTION_BY_KIND[job.sourceKind]
    : DEFAULT_SHARE_DESCRIPTION;

  return {
    title,
    description,
    robots: { index: false, follow: false },
  };
}
