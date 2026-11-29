import { EvidenceRecordSchema, type JobDetail } from "@kylosonic/opencontext-schemas";
import { loadJobResultsData } from "@/server/jobs/loadJobResults";

const MAX_BRIEF_CHARS = 45_000;
const MAX_FINDINGS = 12;

function appBaseUrl(): string {
  const configured =
    process.env.APP_BASE_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  try {
    return new URL(configured || "http://localhost:3000").origin;
  } catch {
    return "http://localhost:3000";
  }
}

function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_[\]<>])/g, "\\$1").replace(/[\r\n]+/g, " ");
}

function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  const minuteText = String(minutes).padStart(2, "0");
  const secondText = String(remainder).padStart(2, "0");
  return hours > 0 ? `${hours}:${minuteText}:${secondText}` : `${minuteText}:${secondText}`;
}

export function connectorBriefTitle(job: JobDetail): string {
  return `OpenContext: ${job.displayName}`.slice(0, 240);
}

export async function buildConnectorBrief(job: JobDetail): Promise<string> {
  const [data, appUrl] = await Promise.all([
    loadJobResultsData(job.id),
    Promise.resolve(appBaseUrl()),
  ]);
  const json =
    typeof data.json === "object" && data.json !== null && !Array.isArray(data.json)
      ? (data.json as Record<string, unknown>)
      : {};
  const evidence = EvidenceRecordSchema.array().safeParse(json.evidence);
  const findings = evidence.success
    ? evidence.data.slice(0, MAX_FINDINGS).map((record) => {
        const source = record.endSec !== undefined
          ? `${formatTimestamp(record.timestampSec)}–${formatTimestamp(record.endSec)}`
          : formatTimestamp(record.timestampSec);
        return `- **E${record.id}** · ${record.kind} · ${source} · ${record.certainty} — ${escapeMarkdown(record.text).slice(0, 1_200)}`;
      })
    : [];
  const body = [
    "## OpenContext evidence brief",
    "",
    `**Job:** ${escapeMarkdown(job.displayName)}`,
    `**Status:** ${job.status}`,
    `**Detail level:** ${job.detailLevel}`,
    `**Open in OpenContext:** ${appUrl}/app/jobs/${encodeURIComponent(job.id)}`,
    "",
    "### Evidence-linked findings",
    "",
    findings.length > 0
      ? findings.join("\n")
      : "_No finalized evidence ledger is available for this partial result._",
    "",
    "---",
    "_Exported from OpenContext. Evidence IDs and timestamps refer to the linked analysis._",
  ].join("\n");
  return body.slice(0, MAX_BRIEF_CHARS);
}
