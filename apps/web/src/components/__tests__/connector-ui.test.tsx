// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConnectorExportPanel } from "@/components/app/connector-export-panel";
import { WorkspaceConnectorsPanel } from "@/components/app/workspace-connectors-panel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("connector UI", () => {
  it("creates a GitHub issue and opens the returned URL", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          kind: "created",
          provider: "GITHUB",
          url: "https://github.com/acme/checkout/issues/42",
          externalId: "42",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(<ConnectorExportPanel jobId="job-1" workspaceName="Product" />);

    expect(screen.getByText(/Send to Product/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send to GitHub" }));
    await waitFor(() => {
      expect(screen.getByText("GitHub item created.")).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/jobs/job-1/connectors/github",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ action: "create_issue" }),
      }),
    );
    expect(
      screen.getByRole("link", { name: /Open created issue/ }).getAttribute("href"),
    ).toBe("https://github.com/acme/checkout/issues/42");
  });

  it("prepares a prefilled issue with a copyable full brief", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          kind: "prefill",
          url: "https://github.com/acme/checkout/issues/new?title=OpenContext",
          brief: "## OpenContext evidence brief\n\n- E1",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(<ConnectorExportPanel jobId="job-1" workspaceName="Product" />);
    await user.selectOptions(screen.getByLabelText("GitHub action"), "prefill");
    await user.click(screen.getByRole("button", { name: "Send to GitHub" }));
    await waitFor(() => {
      expect(screen.getByText("GitHub issue draft prepared.")).toBeTruthy();
    });
    expect(
      screen
        .getByRole("link", { name: /Open prefilled GitHub issue/ })
        .getAttribute("href"),
    ).toContain("issues/new");
    expect(screen.getByRole("button", { name: "Copy full brief" })).toBeTruthy();
  });

  it("requires a pull request number and sends it to the API", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          kind: "created",
          provider: "GITHUB",
          url: "https://github.com/acme/checkout/pull/7#issuecomment-99",
          externalId: "99",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(<ConnectorExportPanel jobId="job-1" />);
    await user.selectOptions(
      screen.getByLabelText("GitHub action"),
      "comment_pull_request",
    );
    expect(
      (screen.getByRole("button", { name: "Send to GitHub" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await user.type(screen.getByLabelText("GitHub pull request number"), "7");
    await user.click(screen.getByRole("button", { name: "Send to GitHub" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/jobs/job-1/connectors/github",
        expect.objectContaining({
          body: JSON.stringify({
            action: "comment_pull_request",
            pullRequestNumber: 7,
          }),
        }),
      );
    });
  });

  it("creates a Linear issue", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          kind: "created",
          provider: "LINEAR",
          url: "https://linear.app/acme/issue/ENG-123",
          externalId: "ENG-123",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(<ConnectorExportPanel jobId="job-1" />);
    await user.click(screen.getByRole("button", { name: "Create Linear issue" }));
    await waitFor(() => {
      expect(screen.getByText(/Linear issue ENG-123/)).toBeTruthy();
    });
    expect(
      screen.getByRole("link", { name: /Open created issue/ }).getAttribute("href"),
    ).toBe("https://linear.app/acme/issue/ENG-123");
  });

  it("configures GitHub without rendering the submitted token", async () => {
    const user = userEvent.setup();
    const token = "github_pat_123456789012345678901234";
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "connector-1",
            workspaceId: "ws-1",
            provider: "GITHUB",
            config: { repo: "acme/checkout" },
            secretPrefix: token.slice(0, 8),
            createdAt: "2026-11-29T00:00:00.000Z",
            updatedAt: "2026-11-29T00:00:00.000Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    render(<WorkspaceConnectorsPanel workspaceId="ws-1" />);
    await user.type(screen.getByLabelText("GitHub repository"), "acme/checkout");
    await user.type(screen.getByLabelText("Connector API token"), token);
    await user.click(screen.getByRole("button", { name: "Save GitHub connector" }));
    await waitFor(() => {
      expect(screen.getByText("GitHub connector saved.")).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/workspaces/ws-1/connectors/github",
      expect.objectContaining({
        method: "PUT",
        body: expect.stringContaining("acme/checkout"),
      }),
    );
    expect(document.body.textContent).not.toContain(token);
    expect((screen.getByLabelText("Connector API token") as HTMLInputElement).value).toBe(
      "",
    );
  });
});
