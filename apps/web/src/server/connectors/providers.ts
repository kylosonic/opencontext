import type {
  ConnectorExportResponse,
  GitHubConnectorAction,
} from "@kylosonic/opencontext-schemas";
import type {
  GitHubConnectorConfig,
  LinearConnectorConfig,
} from "./config";

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_PROVIDER_RESPONSE_BYTES = 256 * 1024;
export type ConnectorFetch = typeof fetch;

export class ConnectorProviderError extends Error {
  constructor(readonly provider: "GITHUB" | "LINEAR", message: string) {
    super(message);
  }
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_PROVIDER_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Provider response exceeded the safety limit");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function providerHeaders(token: string, github = false): HeadersInit {
  return {
    Accept: github ? "application/vnd.github+json" : "application/json",
    Authorization: github ? `Bearer ${token}` : token,
    "Content-Type": "application/json",
    ...(github
      ? {
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "OpenContext-Connectors/1",
        }
      : {}),
  };
}

async function providerRequest(
  fetchImpl: ConnectorFetch,
  provider: "GITHUB" | "LINEAR",
  url: string,
  token: string,
  body: unknown,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: providerHeaders(token, provider === "GITHUB"),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: "error",
    });
  } catch {
    throw new ConnectorProviderError(provider, `${provider} request failed`);
  }
  if (!response.ok) {
    throw new ConnectorProviderError(
      provider,
      `${provider} returned HTTP ${response.status}`,
    );
  }
  const payload = await boundedJson(response);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ConnectorProviderError(provider, `${provider} returned invalid JSON`);
  }
  return payload as Record<string, unknown>;
}

export function githubPrefillUrl(
  config: GitHubConnectorConfig,
  title: string,
  brief: string,
): string | null {
  const params = new URLSearchParams({ title, body: brief });
  const url = `https://github.com/${config.repo}/issues/new?${params.toString()}`;
  return url.length <= 7_000 ? url : null;
}

export async function exportGithub(
  fetchImpl: ConnectorFetch,
  config: GitHubConnectorConfig,
  token: string,
  action: GitHubConnectorAction,
  title: string,
  brief: string,
): Promise<ConnectorExportResponse> {
  if (action.action === "prefill") {
    return {
      kind: "prefill",
      url: githubPrefillUrl(config, title, brief),
      brief,
    };
  }
  const endpoint =
    action.action === "create_issue"
      ? `https://api.github.com/repos/${config.repo}/issues`
      : `https://api.github.com/repos/${config.repo}/issues/${action.pullRequestNumber}/comments`;
  const payload = await providerRequest(
    fetchImpl,
    "GITHUB",
    endpoint,
    token,
    action.action === "create_issue" ? { title, body: brief } : { body: brief },
  );
  const url = typeof payload.html_url === "string" ? payload.html_url : "";
  const externalId =
    typeof payload.id === "number"
      ? String(payload.id)
      : typeof payload.number === "number"
        ? String(payload.number)
        : "";
  if (!url || !externalId) {
    throw new ConnectorProviderError("GITHUB", "GitHub response was missing issue metadata");
  }
  return { kind: "created", provider: "GITHUB", url, externalId };
}

export async function exportLinear(
  fetchImpl: ConnectorFetch,
  config: LinearConnectorConfig,
  token: string,
  title: string,
  brief: string,
): Promise<ConnectorExportResponse> {
  const payload = await providerRequest(
    fetchImpl,
    "LINEAR",
    "https://api.linear.app/graphql",
    token,
    {
      query:
        "mutation IssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }",
      variables: {
        input: { teamId: config.teamId, title, description: brief },
      },
    },
  );
  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    throw new ConnectorProviderError("LINEAR", "Linear rejected the issue export");
  }
  const issueCreate =
    typeof payload.data === "object" && payload.data !== null
      ? (payload.data as Record<string, unknown>).issueCreate
      : null;
  const result =
    typeof issueCreate === "object" && issueCreate !== null
      ? (issueCreate as Record<string, unknown>)
      : null;
  const issue =
    result && typeof result.issue === "object" && result.issue !== null
      ? (result.issue as Record<string, unknown>)
      : null;
  if (!result?.success || !issue || typeof issue.url !== "string") {
    throw new ConnectorProviderError("LINEAR", "Linear did not create an issue");
  }
  return {
    kind: "created",
    provider: "LINEAR",
    url: issue.url,
    externalId:
      typeof issue.identifier === "string"
        ? issue.identifier
        : typeof issue.id === "string"
          ? issue.id
          : "linear-issue",
  };
}
