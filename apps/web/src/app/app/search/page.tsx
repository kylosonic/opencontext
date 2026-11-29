import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { EvidenceSearch } from "@/components/app/evidence-search";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { listWorkspaces } from "@/server/workspaces";

export const metadata: Metadata = {
  title: "Search evidence — OpenContext",
  description:
    "Search transcripts, OCR, visual observations, and job names across your accessible analyses.",
};

export const dynamic = "force-dynamic";

export default async function SearchPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/auth/signin?callbackUrl=${encodeURIComponent("/app/search")}`);
  }
  const workspaces = await listWorkspaces(session.user.id);

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Container className="pb-16 pt-10">
          <div className="mx-auto max-w-4xl">
            <div className="mb-8 flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="label-mono">Evidence search</p>
                <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                  Find the moment
                </h1>
                <p className="mt-3 max-w-2xl text-base leading-relaxed text-ink-muted">
                  Search spoken words, on-screen text, scene descriptions, and job
                  names. Timestamp results jump directly into the source video or audio.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <ButtonLink href="/app/jobs" variant="ghost" size="sm">Jobs</ButtonLink>
                <ButtonLink href="/app/new" size="sm">New analysis</ButtonLink>
              </div>
            </div>

            <EvidenceSearch
              workspaces={workspaces.map(({ id, name }) => ({ id, name }))}
            />

            <div className="mt-10 flex items-center justify-between border-t border-line pt-4">
              <p className="text-xs text-ink-faint">
                Search only returns personal jobs and teams you currently belong to.
              </p>
              <Link
                href="/auth/signout"
                className="text-xs text-ink-faint underline-offset-2 hover:text-ink hover:underline"
              >
                Sign out
              </Link>
            </div>
          </div>
        </Container>
      </main>
      <SiteFooter />
    </>
  );
}
