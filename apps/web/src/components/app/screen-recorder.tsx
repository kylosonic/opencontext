"use client";

import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { MAX_BYTES } from "./upload-rules";

export const MAX_RECORDING_MS = 10 * 60 * 1000;
const RECORDER_MIME_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
] as const;

type RecorderState =
  | "idle"
  | "starting"
  | "recording"
  | "paused"
  | "review"
  | "error";

interface AudioContextLike {
  createMediaStreamDestination(): { stream: MediaStream };
  createMediaStreamSource(stream: MediaStream): { connect(destination: unknown): void };
  resume?(): Promise<void>;
  close(): Promise<void>;
}

type AudioContextConstructor = new () => AudioContextLike;

function audioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") return null;
  const candidate = window as typeof window & {
    webkitAudioContext?: AudioContextConstructor;
  };
  return (
    (window.AudioContext as unknown as AudioContextConstructor | undefined) ??
    candidate.webkitAudioContext ??
    null
  );
}

function preferredMimeType(): string | null {
  if (typeof MediaRecorder.isTypeSupported !== "function") return null;
  return (
    RECORDER_MIME_CANDIDATES.find((candidate) =>
      MediaRecorder.isTypeSupported(candidate),
    ) ?? null
  );
}

function extensionForMime(mime: string): "mp4" | "webm" {
  return mime.toLowerCase().startsWith("video/mp4") ? "mp4" : "webm";
}

function recordingFilename(mime: string): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  return `recording-${stamp}.${extensionForMime(mime)}`;
}

function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(0, bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function stopStream(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export function ScreenRecorder({
  onUseRecording,
  onBusyChange,
}: {
  onUseRecording: (file: File) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const recorderRef = useRef<MediaRecorder | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const microphoneStreamRef = useRef<MediaStream | null>(null);
  const composedStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContextLike | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordedBytesRef = useRef(0);
  const startedAtRef = useRef(0);
  const elapsedBeforePauseRef = useRef(0);
  const [supported] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof MediaRecorder !== "undefined" &&
      typeof navigator.mediaDevices?.getDisplayMedia === "function",
  );
  const [microphoneSupported] = useState(
    () => typeof navigator.mediaDevices?.getUserMedia === "function",
  );
  const [includeMicrophone, setIncludeMicrophone] = useState(microphoneSupported);
  const [state, setState] = useState<RecorderState>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recordedBytes, setRecordedBytes] = useState(0);
  const [recording, setRecording] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  function releaseMedia(): void {
    stopStream(profileStream(composedStreamRef.current, displayStreamRef.current));
    stopStream(displayStreamRef.current);
    stopStream(microphoneStreamRef.current);
    composedStreamRef.current = null;
    displayStreamRef.current = null;
    microphoneStreamRef.current = null;
    const context = audioContextRef.current;
    audioContextRef.current = null;
    if (context) void context.close().catch(() => undefined);
  }

  function releaseMicrophone(): void {
    stopStream(microphoneStreamRef.current);
    microphoneStreamRef.current = null;
    composedStreamRef.current = null;
    const context = audioContextRef.current;
    audioContextRef.current = null;
    if (context) void context.close().catch(() => undefined);
  }

  useEffect(() => {
    return () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }
      recorderRef.current = null;
      releaseMedia();
    };
  }, []);

  useEffect(() => {
    if (state !== "recording") return;
    const interval = window.setInterval(() => {
      const next = elapsedBeforePauseRef.current + Date.now() - startedAtRef.current;
      setElapsedMs(next);
      if (next >= MAX_RECORDING_MS) {
        setWarning("Recording stopped at the 10-minute browser limit.");
        recorderRef.current?.stop();
      }
    }, 250);
    return () => window.clearInterval(interval);
  }, [state]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function startRecording(): Promise<void> {
    if (
      !supported ||
      state === "starting" ||
      state === "recording" ||
      state === "paused"
    ) {
      return;
    }
    setError(null);
    setWarning(null);
    setRecording(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    chunksRef.current = [];
    elapsedBeforePauseRef.current = 0;
    setElapsedMs(0);
    setRecordedBytes(0);
    recordedBytesRef.current = 0;

    try {
      setState("starting");
      onBusyChange?.(true);
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      displayStreamRef.current = display;
      display.getVideoTracks()[0]?.addEventListener(
        "ended",
        () => {
          const recorder = recorderRef.current;
          if (recorder?.state === "recording") {
            elapsedBeforePauseRef.current += Date.now() - startedAtRef.current;
            setElapsedMs(elapsedBeforePauseRef.current);
          }
          if (recorder && recorder.state !== "inactive") recorder.stop();
        },
        { once: true },
      );
      let composed = display;

      if (includeMicrophone) {
        try {
          const microphone = await navigator.mediaDevices.getUserMedia({
            audio: true,
          });
          microphoneStreamRef.current = microphone;
          const AudioContextClass = audioContextConstructor();
          if (!AudioContextClass) {
            stopStream(microphone);
            throw new Error("This browser cannot mix microphone audio.");
          }
          const context = new AudioContextClass();
          audioContextRef.current = context;
          const destination = context.createMediaStreamDestination();
          for (const stream of [display, microphone]) {
            if (stream.getAudioTracks().length > 0) {
              context.createMediaStreamSource(stream).connect(destination);
            }
          }
          await context.resume?.();
          composed = new MediaStream([
            ...display.getVideoTracks(),
            ...destination.stream.getAudioTracks(),
          ]);
          composedStreamRef.current = composed;
        } catch (microphoneError) {
          releaseMicrophone();
          // Keep the display stream and continue with display-only recording.
          displayStreamRef.current = display;
          composed = display;
          setIncludeMicrophone(false);
          setWarning(
            microphoneError instanceof DOMException &&
              microphoneError.name === "NotAllowedError"
              ? "Microphone access was denied. Recording screen-only audio instead."
              : "Microphone audio could not be started. Recording screen-only audio instead.",
          );
        }
      }

      const selectedMime = preferredMimeType();
      const recorder = selectedMime
        ? new MediaRecorder(composed, {
            mimeType: selectedMime,
            videoBitsPerSecond: 2_500_000,
          })
        : new MediaRecorder(composed);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (!event.data || event.data.size === 0) return;
        const current = recordedBytesRef.current;
        if (current + event.data.size > MAX_BYTES) {
          setWarning("Recording stopped before it exceeded the 500 MB upload limit.");
          if (recorder.state !== "inactive") recorder.stop();
          return;
        }
        chunksRef.current.push(event.data);
        recordedBytesRef.current = current + event.data.size;
        setRecordedBytes(recordedBytesRef.current);
      };

      recorder.onerror = () => {
        setError("The browser stopped recording unexpectedly.");
        setState("error");
        onBusyChange?.(false);
        releaseMedia();
      };

      recorder.onstop = () => {
        if (recorder.state === "recording") {
          elapsedBeforePauseRef.current += Date.now() - startedAtRef.current;
        }
        const chunks = chunksRef.current;
        releaseMedia();
        if (chunks.length === 0) {
          setError("The recording did not contain any media. Try recording again.");
          setState("error");
          onBusyChange?.(false);
          return;
        }
        const finalElapsed = Math.min(MAX_RECORDING_MS, elapsedBeforePauseRef.current);
        setElapsedMs((current) => Math.max(current, finalElapsed));
        onBusyChange?.(false);
        const mime = recorder.mimeType || selectedMime || "video/webm";
        const file = new File(chunks, recordingFilename(mime), {
          type: mime.split(";", 1)[0],
        });
        if (file.size > MAX_BYTES) {
          setError("The recording exceeded the 500 MB upload limit.");
          setState("error");
          return;
        }
        setRecording(file);
        setRecordedBytes(file.size);
        setPreviewUrl(URL.createObjectURL(file));
        setState("review");
      };

      recorder.start(1_000);
      startedAtRef.current = Date.now();
      setState("recording");
    } catch (caught) {
      releaseMedia();
      onBusyChange?.(false);
      const name = caught instanceof DOMException ? caught.name : "";
      setError(
        name === "NotAllowedError"
          ? "Screen or microphone access was denied. Choose a tab or screen and allow audio access to continue."
          : caught instanceof Error
            ? caught.message
            : "Could not start screen recording.",
      );
      setState("idle");
    }
  }

  function pauseRecording(): void {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    elapsedBeforePauseRef.current += Date.now() - startedAtRef.current;
    setElapsedMs(elapsedBeforePauseRef.current);
    recorder.pause();
    setState("paused");
  }

  function resumeRecording(): void {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "paused") return;
    recorder.resume();
    startedAtRef.current = Date.now();
    setState("recording");
  }

  function stopRecording(): void {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    if (recorder.state === "recording") {
      elapsedBeforePauseRef.current += Date.now() - startedAtRef.current;
    }
    setElapsedMs(elapsedBeforePauseRef.current);
    recorder.stop();
  }

  function discardRecording(): void {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setRecording(null);
    setElapsedMs(0);
    setRecordedBytes(0);
    recordedBytesRef.current = 0;
    chunksRef.current = [];
    setError(null);
    setWarning(null);
    setState("idle");
  }

  if (!supported) {
    return (
      <Card>
        <h2 className="text-base font-semibold text-ink">Record your screen</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          This browser does not expose screen capture and MediaRecorder. Use a
          current Chrome, Edge, Firefox, or Safari release, or upload a video file instead.
        </p>
      </Card>
    );
  }

  return (
    <Card
      aria-busy={
        state === "starting" || state === "recording" || state === "paused"
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink">Record your screen</h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-muted">
            Capture a tab, window, or full screen with optional microphone audio.
            The recording stays in this browser until you choose Use recording.
          </p>
        </div>
        <Badge tone="neutral" mono>10 minute cap</Badge>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={includeMicrophone}
            onChange={(event) => setIncludeMicrophone(event.target.checked)}
            disabled={
              !microphoneSupported || state === "recording" || state === "paused"
            }
            className="size-4 rounded border-line"
          />
          {microphoneSupported ? "Include microphone" : "Microphone unavailable"}
        </label>
        {(state === "recording" || state === "paused") && (
          <span className="flex items-center gap-2 rounded-full border border-line bg-panel-muted px-3 py-1 text-xs text-ink">
            <span className="size-2 rounded-full bg-err" aria-hidden="true" />
            <span className="font-mono">{formatDuration(elapsedMs)}</span>
            <span className="text-ink-faint">{formatBytes(recordedBytes)}</span>
          </span>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {state === "starting" && (
          <Button type="button" disabled>
            Requesting screen access…
          </Button>
        )}
        {state === "idle" || state === "error" ? (
          <Button type="button" onClick={() => void startRecording()}>
            {state === "error" ? "Start a new recording" : "Start recording"}
          </Button>
        ) : null}
        {state === "recording" && (
          <>
            <Button type="button" variant="secondary" onClick={pauseRecording}>
              Pause
            </Button>
            <Button type="button" variant="danger" onClick={stopRecording}>
              Stop
            </Button>
          </>
        )}
        {state === "paused" && (
          <>
            <Button type="button" variant="secondary" onClick={resumeRecording}>
              Resume
            </Button>
            <Button type="button" variant="danger" onClick={stopRecording}>
              Stop
            </Button>
          </>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm text-err">
          {error}
        </p>
      )}
      {warning && (
        <p role="status" className="mt-3 text-sm text-warn">
          {warning}
        </p>
      )}

      {state === "review" && recording && previewUrl && (
        <div className="mt-5 space-y-3">
          <video
            controls
            src={previewUrl}
            aria-label="Screen recording preview"
            className="max-h-96 w-full rounded-lg border border-line bg-black"
          />
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <Badge tone="success">Ready</Badge>
            <span className="font-mono">{formatDuration(elapsedMs)}</span>
            <span className="font-mono">{formatBytes(recording.size)}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => onUseRecording(recording)}>
              Use recording
            </Button>
            <Button type="button" variant="ghost" onClick={discardRecording}>
              Discard &amp; re-record
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function profileStream(
  composed: MediaStream | null,
  display: MediaStream | null,
): MediaStream | null {
  return composed && composed !== display ? composed : null;
}
