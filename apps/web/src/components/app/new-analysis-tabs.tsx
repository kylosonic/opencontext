"use client";

import { useId, useState } from "react";
import { NewJobForm } from "@/components/app/new-job-form";
import { ScreenRecorder } from "@/components/app/screen-recorder";
import { UrlImportForm } from "@/components/app/url-import-form";
import { cx } from "@/components/ui/cx";
import type { WorkspaceOption } from "@/components/app/upload-transfer";

type Mode = "upload" | "record" | "url";

const TABS: Array<{ id: Mode; label: string }> = [
  { id: "upload", label: "Upload files" },
  { id: "record", label: "Record screen" },
  { id: "url", label: "Import URL" },
];

export function NewAnalysisTabs({ workspaces }: { workspaces: WorkspaceOption[] }) {
  const id = useId();
  const [mode, setMode] = useState<Mode>("upload");
  const [recordedFile, setRecordedFile] = useState<File | null>(null);
  const [uploadGeneration, setUploadGeneration] = useState(0);
  const [recorderBusy, setRecorderBusy] = useState(false);

  function useRecording(file: File): void {
    setRecordedFile(file);
    setUploadGeneration((current) => current + 1);
    setMode("upload");
  }

  return (
    <div className="space-y-5">
      <div
        role="tablist"
        aria-label="Analysis source"
        className="grid grid-cols-3 rounded-lg border border-line bg-panel-muted p-1"
      >
        {TABS.map((tab) => (
          <button
            key={tab.id}
            id={`${id}-${tab.id}-tab`}
            type="button"
            role="tab"
            aria-selected={mode === tab.id}
            aria-controls={`${id}-${tab.id}-panel`}
            onClick={() => setMode(tab.id)}
            disabled={recorderBusy && tab.id !== "record"}
            className={cx(
              "rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
              mode === tab.id
                ? "bg-panel text-ink shadow-sm"
                : "text-ink-muted hover:text-ink",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div
        id={`${id}-${mode}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-${mode}-tab`}
      >
        {mode === "upload" && (
          <NewJobForm
            key={uploadGeneration}
            workspaces={workspaces}
            initialFile={recordedFile}
          />
        )}
        {mode === "record" && (
          <ScreenRecorder
            onUseRecording={useRecording}
            onBusyChange={setRecorderBusy}
          />
        )}
        {mode === "url" && <UrlImportForm workspaces={workspaces} />}
      </div>
    </div>
  );
}
