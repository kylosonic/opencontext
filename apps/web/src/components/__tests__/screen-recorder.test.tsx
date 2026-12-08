// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { NewAnalysisTabs } from "@/components/app/new-analysis-tabs";
import { ScreenRecorder } from "@/components/app/screen-recorder";

class MockTrack {
  readonly stop = vi.fn();
  private readonly endedListeners = new Set<() => void>();

  constructor(readonly kind: "audio" | "video") {}

  addEventListener(event: string, listener: () => void): void {
    if (event === "ended") this.endedListeners.add(listener);
  }

  emitEnded(): void {
    for (const listener of this.endedListeners) listener();
  }
}

class MockMediaStream {
  constructor(readonly tracks: MockTrack[]) {}

  getTracks(): MockTrack[] {
    return this.tracks;
  }

  getAudioTracks(): MockTrack[] {
    return this.tracks.filter((track) => track.kind === "audio");
  }

  getVideoTracks(): MockTrack[] {
    return this.tracks.filter((track) => track.kind === "video");
  }
}

class MockMediaRecorder {
  static instances: MockMediaRecorder[] = [];
  static isTypeSupported = vi.fn((mime: string) =>
    mime === "video/webm;codecs=vp9,opus" || mime === "video/webm",
  );

  state: RecordingState = "inactive";
  readonly mimeType: string;
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(
    readonly stream: MediaStream,
    options?: MediaRecorderOptions,
  ) {
    this.mimeType = options?.mimeType ?? "video/webm";
    MockMediaRecorder.instances.push(this);
  }

  start = vi.fn(() => {
    this.state = "recording";
  });

  pause = vi.fn(() => {
    this.state = "paused";
  });

  resume = vi.fn(() => {
    this.state = "recording";
  });

  stop = vi.fn(() => {
    this.state = "inactive";
    queueMicrotask(() => this.onstop?.());
  });

  emitData(size = 64): void {
    this.ondataavailable?.({ data: new Blob([new Uint8Array(size)]) } as BlobEvent);
  }
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  readonly destinationStream = new MockMediaStream([new MockTrack("audio")]);
  readonly close = vi.fn(async () => undefined);
  readonly connect = vi.fn();

  constructor() {
    MockAudioContext.instances.push(this);
  }

  createMediaStreamDestination() {
    return { stream: this.destinationStream };
  }

  createMediaStreamSource() {
    return { connect: this.connect };
  }
}

interface Harness {
  displayVideo: MockTrack;
  displayAudio: MockTrack;
  microphoneAudio: MockTrack;
  getDisplayMedia: ReturnType<typeof vi.fn>;
  getUserMedia: ReturnType<typeof vi.fn>;
}

function installBrowserMocks(options?: { microphone?: boolean }): Harness {
  const displayVideo = new MockTrack("video");
  const displayAudio = new MockTrack("audio");
  const microphoneAudio = new MockTrack("audio");
  const displayStream = new MockMediaStream([displayVideo, displayAudio]);
  const microphoneStream = new MockMediaStream([microphoneAudio]);
  const getDisplayMedia = vi.fn(async () => displayStream);
  const getUserMedia = vi.fn(async () => microphoneStream);

  Object.defineProperty(globalThis, "MediaStream", {
    configurable: true,
    value: MockMediaStream,
  });
  Object.defineProperty(window, "MediaRecorder", {
    configurable: true,
    value: MockMediaRecorder,
  });
  Object.defineProperty(window, "AudioContext", {
    configurable: true,
    value: MockAudioContext,
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getDisplayMedia,
      getUserMedia,
      ...(options?.microphone === false ? { getUserMedia: undefined } : {}),
    },
  });
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:recording-preview"),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
  MockMediaRecorder.instances = [];
  MockAudioContext.instances = [];
  return {
    displayVideo,
    displayAudio,
    microphoneAudio,
    getDisplayMedia,
    getUserMedia,
  };
}

beforeEach(() => {
  installBrowserMocks();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ScreenRecorder", () => {
  it("shows a graceful fallback when screen capture is unsupported", () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {},
    });
    render(<ScreenRecorder onUseRecording={vi.fn()} />);
    expect(screen.getByText(/does not expose screen capture/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start recording" })).toBeNull();
  });

  it("records, pauses/resumes, previews, cleans tracks, and hands off a WebM file", async () => {
    const user = userEvent.setup();
    const harness = installBrowserMocks();
    const onUseRecording = vi.fn();
    render(<ScreenRecorder onUseRecording={onUseRecording} />);

    await user.click(screen.getByRole("button", { name: "Start recording" }));
    expect(harness.getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: true });
    expect(harness.getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(MockAudioContext.instances[0]?.connect).toHaveBeenCalledTimes(2);

    const recorder = MockMediaRecorder.instances[0]!;
    expect(recorder.start).toHaveBeenCalledWith(1_000);
    expect(recorder.mimeType).toBe("video/webm;codecs=vp9,opus");

    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(recorder.pause).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(recorder.resume).toHaveBeenCalled();

    act(() => recorder.emitData(256));
    await user.click(screen.getByRole("button", { name: "Stop" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Screen recording preview")).toBeTruthy();
    });
    expect(harness.displayVideo.stop).toHaveBeenCalled();
    expect(harness.displayAudio.stop).toHaveBeenCalled();
    expect(harness.microphoneAudio.stop).toHaveBeenCalled();
    expect(MockAudioContext.instances[0]?.close).toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Use recording" }));
    expect(onUseRecording).toHaveBeenCalledTimes(1);
    const file = onUseRecording.mock.calls[0]![0] as File;
    expect(file.name).toMatch(/^recording-\d{8}-\d{6}\.webm$/);
    expect(file.type).toBe("video/webm");
    expect(file.size).toBe(256);
  });

  it("records screen video when microphone capture is unavailable", async () => {
    const user = userEvent.setup();
    const harness = installBrowserMocks({ microphone: false });
    render(<ScreenRecorder onUseRecording={vi.fn()} />);

    const microphone = screen.getByRole("checkbox", {
      name: "Microphone unavailable",
    }) as HTMLInputElement;
    expect(microphone.disabled).toBe(true);
    expect(microphone.checked).toBe(false);
    await user.click(screen.getByRole("button", { name: "Start recording" }));
    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(MockMediaRecorder.instances[0]?.start).toHaveBeenCalled();
  });

  it("falls back to display-only recording when microphone permission is denied", async () => {
    const user = userEvent.setup();
    const harness = installBrowserMocks();
    harness.getUserMedia.mockRejectedValueOnce(
      new DOMException("Permission denied", "NotAllowedError"),
    );
    render(<ScreenRecorder onUseRecording={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Start recording" }));

    expect(screen.getByRole("status").textContent).toMatch(/screen-only/i);
    expect(harness.displayVideo.stop).not.toHaveBeenCalled();
    expect(harness.displayAudio.stop).not.toHaveBeenCalled();
    expect(MockMediaRecorder.instances[0]?.stream).toMatchObject({
      tracks: [harness.displayVideo, harness.displayAudio],
    });
  });

  it("stops every acquired track when unmounted mid-recording", async () => {
    const user = userEvent.setup();
    const harness = installBrowserMocks();
    const { unmount } = render(<ScreenRecorder onUseRecording={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Start recording" }));
    const recorder = MockMediaRecorder.instances[0]!;

    unmount();

    expect(recorder.stop).toHaveBeenCalled();
    expect(harness.displayVideo.stop).toHaveBeenCalled();
    expect(harness.displayAudio.stop).toHaveBeenCalled();
    expect(harness.microphoneAudio.stop).toHaveBeenCalled();
  });

  it("hands the recorded File to the upload form through the source tabs", async () => {
    const user = userEvent.setup();
    installBrowserMocks();
    render(<NewAnalysisTabs workspaces={[]} />);

    await user.click(screen.getByRole("tab", { name: "Record screen" }));
    await user.click(screen.getByRole("button", { name: "Start recording" }));
    const recorder = MockMediaRecorder.instances[0]!;
    act(() => recorder.emitData(128));
    await user.click(screen.getByRole("button", { name: "Stop" }));
    await screen.findByLabelText("Screen recording preview");
    await user.click(screen.getByRole("button", { name: "Use recording" }));

    expect(
      screen.getByRole("tab", { name: "Upload files" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(await screen.findByText(/^recording-\d{8}-\d{6}\.webm$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Analyze video" })).toBeTruthy();
  });
});
