"""Generate the original procedural score used by the OpenContext launch film."""

from __future__ import annotations

import math
import random
import subprocess
import tempfile
import wave
from array import array
from collections.abc import Callable
from pathlib import Path

SAMPLE_RATE = 48_000
DURATION = 62.0
FRAMES = int(SAMPLE_RATE * DURATION)
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "launch-score.mp3"
random.seed(761)

audio = array("f", [0.0]) * FRAMES


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def note(frequency: float, semitones: float = 0.0) -> float:
    return frequency * (2.0 ** (semitones / 12.0))


def mix_event(
    start: float,
    duration: float,
    generator: Callable[[float], float],
) -> None:
    first = max(0, int(start * SAMPLE_RATE))
    last = min(FRAMES, int((start + duration) * SAMPLE_RATE))
    for sample in range(first, last):
        t = (sample - first) / SAMPLE_RATE
        audio[sample] += generator(t)


def add_pad(start: float, duration: float, frequencies: tuple[float, ...], gain: float) -> None:
    def envelope(t: float) -> float:
        attack = clamp(t / 1.4, 0.0, 1.0)
        release = clamp((duration - t) / 1.2, 0.0, 1.0)
        return attack * release

    mix_event(
        start,
        duration,
        lambda t: sum(
            (
                math.sin(2 * math.pi * frequency * t)
                + 0.26 * math.sin(2 * math.pi * frequency * 2.002 * t)
            )
            * gain
            / len(frequencies)
            for frequency in frequencies
        )
        * envelope(t),
    )


def add_kick(start: float, gain: float = 0.15) -> None:
    duration = 0.42
    sweep = 105.0
    decay = 16.0

    def tone(t: float) -> float:
        phase = 2 * math.pi * (47.0 * t + (sweep / decay) * (1 - math.exp(-decay * t)))
        return math.sin(phase) * gain * math.exp(-t * 13.0)

    mix_event(start, duration, tone)


def add_hat(start: float, gain: float = 0.018) -> None:
    mix_event(
        start,
        0.07,
        lambda t: (random.random() * 2 - 1) * gain * math.exp(-t * 58.0),
    )


def add_click(start: float) -> None:
    mix_event(
        start,
        0.11,
        lambda t: (
            math.sin(2 * math.pi * 1_120 * t) * 0.025 * math.exp(-t * 38)
            + (random.random() * 2 - 1) * 0.012 * math.exp(-t * 72)
        ),
    )


def add_chime(start: float) -> None:
    mix_event(
        start,
        1.15,
        lambda t: (
            math.sin(2 * math.pi * 784 * t) * 0.034 * math.exp(-t * 3.8)
            + math.sin(2 * math.pi * 1_174 * t) * 0.024 * math.exp(-t * 4.8)
            + math.sin(2 * math.pi * 1_568 * t) * 0.012 * math.exp(-t * 6.0)
        ),
    )


def add_whoosh(start: float, duration: float = 0.85, gain: float = 0.025) -> None:
    previous = 0.0

    def sweep(t: float) -> float:
        nonlocal previous
        raw = random.random() * 2 - 1
        filtered = (raw - previous) * 0.45
        previous = raw
        envelope = math.sin(math.pi * clamp(t / duration, 0.0, 1.0)) ** 2
        resonance = math.sin(2 * math.pi * (160 + 820 * (t / duration)) * t) * 0.008
        return (filtered * gain + resonance) * envelope

    mix_event(start, duration, sweep)


def add_pluck(start: float, frequency: float, gain: float = 0.026) -> None:
    mix_event(
        start,
        0.34,
        lambda t: (
            math.sin(2 * math.pi * frequency * t) * gain
            + math.sin(2 * math.pi * frequency * 2.01 * t) * gain * 0.18
        )
        * math.exp(-t * 9.0)
        * clamp(t / 0.008, 0.0, 1.0),
    )


def add_impact(start: float) -> None:
    add_kick(start, 0.18)
    mix_event(
        start,
        1.2,
        lambda t: math.sin(2 * math.pi * 52 * t) * 0.045 * math.exp(-t * 3.8),
    )
    add_whoosh(start - 0.45)


d_minor = (73.42, 110.0, 146.83, 174.61, 220.0)
b_flat = (58.27, 87.31, 116.54, 146.83, 174.61)
f_major = (87.31, 130.81, 174.61, 220.0, 261.63)
c_major = (65.41, 98.0, 130.81, 164.81, 196.0)

chords = [d_minor, b_flat, f_major, c_major]
for index in range(0, 9):
    start = index * 7.0
    add_pad(start, min(8.2, DURATION - start), chords[index % len(chords)], 0.075)

add_pad(0, 8, (36.71, 73.42, 110.0), 0.095)
add_pad(54, 8, (73.42, 110.0, 146.83, 220.0, 293.66), 0.09)

beat = 60.0 / 108.0
t = 7.0
while t < 61.3:
    if int(round(t / beat)) % 2 == 0:
        add_kick(t)
    add_hat(t + 0.02, 0.013 if int(round(t / beat)) % 2 else 0.02)
    t += beat / 2

arp_notes = [293.66, 349.23, 440.0, 523.25, 440.0, 349.23]
step = beat / 2
index = 0
t = 10.0
while t < 53.5:
    chord_index = min(3, int((t - 6.0) // 8.0)) if t >= 6 else 0
    root_multiplier = [1.0, 1.19, 0.79, 1.12][chord_index]
    add_pluck(t, arp_notes[index % len(arp_notes)] * root_multiplier, 0.019)
    t += step
    index += 1

for transition in (5.2, 10.8, 17.7, 25.7, 33.8, 40.7, 47.7, 53.8, 58.2):
    add_impact(transition)

for tick in (13.95, 17.95, 18.9, 19.85, 20.8, 21.75):
    add_click(tick)

add_click(25.55)
add_click(29.65)
add_chime(38.15)
add_click(46.8)
add_chime(54.0)

for sample in range(FRAMES):
    t = sample / SAMPLE_RATE
    fade_in = clamp(t / 0.7, 0.0, 1.0)
    fade_out = clamp((DURATION - t) / 3.0, 0.0, 1.0)
    audio[sample] *= fade_in * fade_out

peak = max(abs(value) for value in audio) or 1.0
scale = 0.82 / peak
for index in range(FRAMES):
    audio[index] = math.tanh(audio[index] * scale * 1.35) * 0.78

# Add mono-compatible stereo width with a short mid/side delay. The dry center
# remains audible when left and right are folded to mono.
delay_samples = round(SAMPLE_RATE * 0.011)
left = array("f", [0.0]) * FRAMES
right = array("f", [0.0]) * FRAMES
for index in range(FRAMES):
    delayed = audio[max(0, index - delay_samples)]
    side = audio[index] - delayed * 0.55
    left[index] = audio[index] + side * 0.10
    right[index] = audio[index] - side * 0.10

stereo_peak = max(max(abs(value) for value in left), max(abs(value) for value in right))
master_gain = (10.0 ** (-1.0 / 20.0)) / stereo_peak
for index in range(FRAMES):
    left[index] *= master_gain
    right[index] *= master_gain

with tempfile.TemporaryDirectory() as temp_dir:
    wav_path = Path(temp_dir) / "launch-score.wav"
    with wave.open(str(wav_path), "wb") as wav_file:
        wav_file.setnchannels(2)
        wav_file.setsampwidth(2)
        wav_file.setframerate(SAMPLE_RATE)
        pcm = array(
            "h",
            (
                int(clamp(channel[index], -1.0, 1.0) * 32767)
                for index in range(FRAMES)
                for channel in (left, right)
            ),
        )
        wav_file.writeframes(pcm.tobytes())

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(wav_path),
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "192k",
            str(OUTPUT),
        ],
        check=True,
    )

print(OUTPUT)
