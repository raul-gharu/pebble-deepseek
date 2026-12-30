#!/usr/bin/env python3
"""
Pebble the Penguin — original music + sound-effect generator.

Everything is synthesised from scratch with numpy (additive oscillators, noise,
envelopes). No samples, recordings or third-party loops are used.

    python3 scripts/generate-audio.py

Outputs 16-bit PCM 32 kHz WAV into public/assets/music (stereo loops) and public/assets/sounds (mono).
Music tracks are rendered so their length is an exact number of bars at the
given tempo, which makes them loop seamlessly (the last bar tail is wrapped
into the head of the buffer).
"""
from __future__ import annotations

import os
import wave

import numpy as np

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
MUSIC = os.path.join(ROOT, 'public', 'assets', 'music')
SOUNDS = os.path.join(ROOT, 'public', 'assets', 'sounds')
SR = 32000
RNG = np.random.default_rng(20261229)

NOTE_OFF = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}


def freq(note: str) -> float:
    """'A4' -> 440.0, 'C#3' etc."""
    if len(note) > 2 and note[1] in '#b':
        name, octv = note[:2], int(note[2:])
    else:
        name, octv = note[0], int(note[1:])
    semi = NOTE_OFF[name] + (octv - 4) * 12 - 12 * 0 + 0
    midi = 12 * (octv + 1) + NOTE_OFF[name]
    return 440.0 * 2 ** ((midi - 69) / 12.0)


def tvec(dur: float, sr: int = SR) -> np.ndarray:
    return np.arange(int(dur * sr)) / sr


def env_adsr(n: int, a: float, d: float, s: float, r: float, sr: int = SR) -> np.ndarray:
    """Sample-accurate-ish ADSR over n samples (a/d/r in seconds, s sustain level)."""
    a_n, d_n, r_n = int(a * sr), int(d * sr), int(r * sr)
    e = np.full(n, s, dtype=np.float32)
    if a_n > 0:
        k = min(a_n, n)
        e[:k] = np.linspace(0, 1, k, endpoint=False)
    if d_n > 0 and n > a_n:
        k = min(d_n, n - a_n)
        e[a_n:a_n + k] = np.linspace(1, s, k, endpoint=False)
    if r_n > 0:
        k = min(r_n, n)
        e[n - k:] *= np.linspace(1, 0, k)
    return e


def additive(f: float, dur: float, partials, vib=0.0, vib_rate=5.5, detune=0.0, sr: int = SR, phase: float = 0.0) -> np.ndarray:
    """Band-unlimited additive tone. partials = [(ratio, amp), ...]."""
    t = tvec(dur, sr)
    out = np.zeros(len(t), dtype=np.float32)
    for det in ((0.0,) if detune == 0 else (-detune, 0.0, detune)):
        ff = f * 2 ** (det / 1200.0)
        ph_mod = 2 * np.pi * ff * t
        if isinstance(vib, np.ndarray) or vib > 0:
            ph_mod = ph_mod + vib * np.sin(2 * np.pi * vib_rate * t)
        for ratio, amp in partials:
            if ff * ratio > sr * 0.45:
                continue
            out += amp * np.sin(ratio * ph_mod + phase * ratio).astype(np.float32)
    return out / (3 if detune else 1)


SAW = [(k, 1.0 / k) for k in range(1, 13)]
SQUARE = [(k, 1.0 / k) for k in range(1, 14, 2)]
TRI = [(k, (1.0 / (k * k)) * (1 if (k // 2) % 2 == 0 else -1)) for k in range(1, 12, 2)]
SOFT = [(1, 1.0), (2, 0.35), (3, 0.12), (4, 0.05)]


# -----------------------------------------------------------------------------
# Instruments (return mono float32 arrays, peak normalised to ~vel)
# -----------------------------------------------------------------------------
def epiano(note: str, dur: float, vel=0.8, sr=SR) -> np.ndarray:
    f = freq(note)
    t = tvec(dur, sr)
    # FM body + tine
    idx = 1.6 * np.exp(-t * 5.0)
    body = np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * 2.0 * f * t))
    tine = 0.35 * np.sin(2 * np.pi * 7.0 * f * t) * np.exp(-t * 18.0)
    body2 = 0.5 * np.sin(2 * np.pi * f * 2.001 * t + idx * np.sin(2 * np.pi * 3.0 * f * t)) * np.exp(-t * 3.0)
    x = (body + tine + body2) * np.exp(-t * 1.8)
    x *= env_adsr(len(t), 0.004, 0.25, 0.55, min(0.25, dur * 0.5), sr)
    return (vel * 0.5 * x).astype(np.float32)


def bass(note: str, dur: float, vel=0.8, sr=SR) -> np.ndarray:
    f = freq(note)
    t = tvec(dur, sr)
    x = np.zeros(len(t), dtype=np.float32)
    # plucked bass: bright harmonics decaying faster than the fundamental
    for k in range(1, 12):
        if f * k > sr * 0.45:
            break
        x += (1.0 / k) * np.sin(2 * np.pi * f * k * t) * np.exp(-t * (2.0 + k * 5.0))
    x += 0.8 * np.sin(2 * np.pi * f * t) * np.exp(-t * 1.2)
    x *= env_adsr(len(t), 0.003, 0.08, 0.8, min(0.06, dur * 0.4), sr)
    return (vel * 0.55 * x).astype(np.float32)


def brass(note: str, dur: float, vel=0.8, sr=SR) -> np.ndarray:
    f = freq(note)
    t = tvec(dur, sr)
    P = [(k, 1.0 / (k ** 0.9)) for k in range(1, 16)]
    x = additive(f, dur, P, vib=0.012 * np.clip((t - 0.15) / 0.3, 0, 1), vib_rate=5.2, sr=sr)
    # "brassy swell": brightness envelope baked by layering an upper-harmonic partial
    hi = additive(f * 2, dur, [(1, 1), (2, 0.5), (3, 0.33)], sr=sr)
    x = x + hi * (0.5 * (1 - np.exp(-t * 14)) * np.exp(-t * 2.5))
    x *= env_adsr(len(t), 0.035, 0.12, 0.82, min(0.09, dur * 0.35), sr)
    return (vel * 0.34 * x).astype(np.float32)


def strings(note: str, dur: float, vel=0.7, sr=SR) -> np.ndarray:
    f = freq(note)
    P = [(k, 1.0 / (k ** 1.15)) for k in range(1, 14)]
    x = additive(f, dur, P, vib=0.02, vib_rate=5.6, detune=7.0, sr=sr)
    t = tvec(dur, sr)
    x *= env_adsr(len(t), 0.12, 0.2, 0.85, min(0.22, dur * 0.4), sr)
    return (vel * 0.36 * x).astype(np.float32)


def lead(note: str, dur: float, vel=0.8, sr=SR) -> np.ndarray:
    f = freq(note)
    t = tvec(dur, sr)
    x = additive(f, dur, SAW[:8], vib=0.035 * np.clip((t - 0.08) / 0.2, 0, 1), vib_rate=6.2, sr=sr)
    x += 0.4 * np.sin(2 * np.pi * f * t)
    x *= env_adsr(len(t), 0.012, 0.1, 0.72, min(0.07, dur * 0.4), sr)
    return (vel * 0.3 * x).astype(np.float32)


def guitar(note: str, dur: float, vel=0.8, sr=SR) -> np.ndarray:
    """Clean funk guitar chop: short, bright attack."""
    f = freq(note)
    t = tvec(dur, sr)
    x = np.zeros(len(t), dtype=np.float32)
    for k in range(1, 10):
        if f * k > sr * 0.45:
            break
        x += np.sin(2 * np.pi * f * k * (1 + 0.0004 * k) * t + k * 0.7) * np.exp(-t * (3.0 + k * 7.0)) / k
    x *= env_adsr(len(t), 0.002, 0.05, 0.6, min(0.05, dur * 0.35), sr)
    return (vel * 0.42 * x).astype(np.float32)


def organ(note: str, dur: float, vel=0.8, sr=SR) -> np.ndarray:
    f = freq(note)
    P = [(1, 1.0), (2, 0.6), (3, 0.4), (4, 0.25), (6, 0.12), (8, 0.08)]
    x = additive(f, dur, P, vib=0.01, vib_rate=6.0, sr=sr)
    t = tvec(dur, sr)
    x *= env_adsr(len(t), 0.01, 0.05, 0.9, min(0.06, dur * 0.3), sr)
    return (vel * 0.3 * x).astype(np.float32)


def pad(note: str, dur: float, vel=0.6, sr=SR) -> np.ndarray:
    f = freq(note)
    P = [(1, 1.0), (2, 0.2), (3, 0.08)]
    x = additive(f, dur, P, vib=0.006, vib_rate=4.3, detune=9.0, sr=sr)
    t = tvec(dur, sr)
    x *= env_adsr(len(t), min(0.4, dur * 0.3), 0.3, 0.85, min(0.5, dur * 0.4), sr)
    return (vel * 0.22 * x).astype(np.float32)


# Drums -----------------------------------------------------------------------
def _noise(n: int) -> np.ndarray:
    return RNG.standard_normal(n).astype(np.float32)


def kick(vel=1.0, sr=SR) -> np.ndarray:
    dur = 0.32
    t = tvec(dur, sr)
    f = 52 + 110 * np.exp(-t * 38)
    ph = 2 * np.pi * np.cumsum(f) / sr
    x = np.sin(ph) * np.exp(-t * 11) + 0.25 * np.exp(-t * 120) * _noise(len(t)) * 0.4
    return np.tanh(x * 1.6) * 0.62 * vel


def snare(vel=1.0, sr=SR) -> np.ndarray:
    dur = 0.24
    t = tvec(dur, sr)
    n = _noise(len(t)) * np.exp(-t * 22)
    body = np.sin(2 * np.pi * (185 + 70 * np.exp(-t * 60)) * t) * np.exp(-t * 30)
    x = 0.6 * n + 0.5 * body
    return np.tanh(x * 1.2) * 0.42 * vel


def hat(vel=1.0, open_=False, sr=SR) -> np.ndarray:
    dur = 0.22 if open_ else 0.06
    t = tvec(dur, sr)
    n = np.diff(_noise(len(t) + 1)).astype(np.float32)       # crude high-pass
    x = n * np.exp(-t * (14 if open_ else 70))
    return x * (0.12 if open_ else 0.16) * vel


def clap(vel=1.0, sr=SR) -> np.ndarray:
    dur = 0.2
    t = tvec(dur, sr)
    n = _noise(len(t))
    e = np.exp(-t * 30) + 0.6 * np.exp(-np.maximum(0, t - 0.012) * 40) * (t > 0.012) + 0.5 * np.exp(-np.maximum(0, t - 0.024) * 28) * (t > 0.024)
    return (n * e * 0.2 * vel).astype(np.float32)


def tom(f0=120.0, vel=1.0, sr=SR) -> np.ndarray:
    dur = 0.26
    t = tvec(dur, sr)
    f = f0 * (1 + 0.5 * np.exp(-t * 24))
    x = np.sin(2 * np.pi * np.cumsum(f) / sr) * np.exp(-t * 13)
    return (x * 0.5 * vel).astype(np.float32)


def crash(vel=1.0, sr=SR) -> np.ndarray:
    dur = 1.4
    t = tvec(dur, sr)
    n = np.diff(_noise(len(t) + 1)).astype(np.float32)
    return (n * np.exp(-t * 3.2) * 0.22 * vel).astype(np.float32)


# -----------------------------------------------------------------------------
# Track builder
# -----------------------------------------------------------------------------
class Track:
    def __init__(self, bpm: float, bars: int, beats_per_bar: int = 4, sr: int = SR):
        self.bpm = bpm
        self.bars = bars
        self.bpb = beats_per_bar
        self.sr = sr
        self.beat = 60.0 / bpm
        self.length = int(round(bars * beats_per_bar * self.beat * sr))
        self.buf = np.zeros((self.length, 2), dtype=np.float32)
        self.swing = 0.0

    def _pos(self, beat: float) -> int:
        # swing: delay off-beat 8ths
        b = beat
        if self.swing > 0:
            frac = b - np.floor(b)
            if abs(frac - 0.5) < 1e-6:
                b += self.swing * 0.5
        return int(round(b * self.beat * self.sr))

    def add(self, beat: float, sig: np.ndarray, gain=1.0, pan=0.0, wrap=True) -> None:
        """Mix a mono signal at `beat`. With wrap=True the tail wraps around the loop point."""
        start = self._pos(beat) % self.length if wrap else self._pos(beat)
        n = len(sig)
        l = gain * min(1.0, 1.0 - pan * 0.7)
        r = gain * min(1.0, 1.0 + pan * 0.7)
        if wrap:
            idx = (start + np.arange(n)) % self.length
            np.add.at(self.buf[:, 0], idx, sig * l)
            np.add.at(self.buf[:, 1], idx, sig * r)
        else:
            start = max(0, start)
            end = min(self.length, start + n)
            if end > start:
                self.buf[start:end, 0] += sig[: end - start] * l
                self.buf[start:end, 1] += sig[: end - start] * r

    def note(self, beat: float, dur: float, inst, note: str, vel=0.8, gain=1.0, pan=0.0) -> None:
        d = max(dur * self.beat, 0.05)
        self.add(beat, inst(note, d, vel, self.sr), gain, pan)

    def chord(self, beat: float, dur: float, inst, notes, vel=0.8, gain=1.0, spread=0.35) -> None:
        for i, n in enumerate(notes):
            self.note(beat, dur, inst, n, vel, gain, pan=(i - (len(notes) - 1) / 2) * spread)

    def drum(self, beat: float, sig: np.ndarray, gain=1.0, pan=0.0) -> None:
        self.add(beat, sig, gain, pan)

    def finish(self, peak=0.86) -> np.ndarray:
        x = self.buf.astype(np.float32)
        # gentle soft-clip + normalise
        x = np.tanh(x * 1.15) / 1.15
        m = float(np.max(np.abs(x))) or 1.0
        x = x * (peak / m)
        return x


def save_wav(path: str, data: np.ndarray, sr: int = SR) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if data.ndim == 1:
        data = np.stack([data, data], axis=1)
    pcm = np.clip(data, -1, 1)
    pcm = (pcm * 32767.0).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    print('  wrote', os.path.relpath(path, ROOT), f'{len(pcm) / sr:.1f}s')


# -----------------------------------------------------------------------------
# MUSIC — original compositions
# -----------------------------------------------------------------------------
def make_title() -> None:
    """'Pebble's Adventure' — 120 BPM, 16 bars, warm keys, funky bass, playful hook (F major)."""
    tr = Track(120, 16)
    tr.swing = 0.22
    prog = [  # (bar -> chord): Fmaj7 | Dm7 | Gm7 | C7  x4 with variation
        ['F3', 'A3', 'C4', 'E4'], ['D3', 'F3', 'A3', 'C4'], ['G3', 'A#3', 'D4', 'F4'], ['C3', 'E3', 'G3', 'A#3'],
    ]
    bass_roots = ['F2', 'D2', 'G2', 'C2']
    bass_fifths = ['C2', 'A1', 'D2', 'G1']
    for bar in range(16):
        b0 = bar * 4
        ci = bar % 4
        # electric piano comping (syncopated)
        for (off, dur, v) in ((0.0, 1.4, 0.8), (1.5, 0.5, 0.6), (2.5, 1.2, 0.7)):
            tr.chord(b0 + off, dur, epiano, prog[ci], v, 0.85, spread=0.5)
        # funky bass
        root, fif = bass_roots[ci], bass_fifths[ci]
        line = [(0.0, 0.7, root, 0.9), (1.0, 0.35, root, 0.6), (1.75, 0.35, fif, 0.65), (2.5, 0.5, root, 0.8),
                (3.0, 0.35, fif, 0.6), (3.5, 0.4, root, 0.7)]
        if bar % 4 == 3:
            line += [(3.75, 0.25, fif, 0.7)]
        for (off, dur, nt, v) in line:
            tr.note(b0 + off, dur, bass, nt, v, 0.95)
        # drums: light kit, rim/hat driven
        tr.drum(b0, kick(1.0), 0.7)
        tr.drum(b0 + 2.5, kick(0.8), 0.55)
        tr.drum(b0 + 1, snare(0.9), 0.65)
        tr.drum(b0 + 3, snare(0.95), 0.7)
        for s in range(8):
            if s % 2 == 1 or s == 0:
                tr.drum(b0 + s * 0.5, hat(0.9 if s % 2 else 0.6, open_=(s == 7 and bar % 2 == 1)), 0.8, pan=0.25)
        if bar % 4 == 3:
            tr.drum(b0 + 3.5, tom(140, 0.8), 0.5, pan=-0.2)
            tr.drum(b0 + 3.75, tom(110, 0.9), 0.5, pan=0.2)
        # pad bed
        tr.chord(b0, 4.0, pad, [n for n in prog[ci]], 0.5, 0.6)
        # lead hook enters after 4 bars (A section) / variations
        if bar >= 4:
            hook_a = [(0.0, 'A4', 0.5), (0.5, 'C5', 0.5), (1.0, 'D5', 0.9), (2.0, 'C5', 0.5), (2.5, 'A4', 0.5), (3.0, 'G4', 0.75)]
            hook_b = [(0.0, 'A4', 0.5), (0.5, 'C5', 0.5), (1.0, 'F5', 0.9), (2.0, 'E5', 0.5), (2.5, 'C5', 0.5), (3.0, 'D5', 0.75)]
            hook_c = [(0.0, 'A#4', 0.5), (0.5, 'D5', 0.5), (1.0, 'G5', 0.9), (2.0, 'F5', 0.5), (2.5, 'D5', 0.5), (3.0, 'C5', 0.75)]
            hook_d = [(0.0, 'G4', 0.5), (0.5, 'A#4', 0.5), (1.0, 'C5', 0.9), (2.0, 'D5', 0.5), (2.5, 'C5', 0.5), (3.0, 'A4', 0.75)]
            hook = [hook_a, hook_b, hook_c, hook_d][ci]
            if bar >= 8 or bar % 4 != 0:
                for (off, nt, dur) in hook:
                    tr.note(b0 + off, dur, lead, nt, 0.62, 0.85, pan=-0.12)
            if bar >= 12:
                for (off, nt, dur) in hook:
                    tr.note(b0 + off + 0.02, dur, brass, nt, 0.6, 0.7, pan=0.2)
    tr.drum(0, crash(0.9), 0.6, pan=-0.3)
    tr.drum(8 * 4, crash(0.9), 0.6, pan=0.3)
    save_wav(os.path.join(MUSIC, 'title.wav'), tr.finish())


def make_frostfall() -> None:
    """'Frostfall Funk' — 150 BPM, 40 bars (64 s), acid-jazz/fusion in E dorian."""
    tr = Track(150, 40, beats_per_bar=4)
    tr.swing = 0.16
    # 8-bar cycle (repeated 5 times with arrangement changes) : Em9 | Em9 | A13 | A13 | Dmaj7 | Bm7 | Cmaj7 | B7#9
    chords = [
        ['E3', 'G3', 'B3', 'D4', 'F#4'], ['E3', 'G3', 'B3', 'D4', 'F#4'], ['A2', 'F#3', 'C#4', 'G4'], ['A2', 'F#3', 'C#4', 'G4'],
        ['D3', 'F#3', 'A3', 'C#4'], ['B2', 'D3', 'F#3', 'A3'], ['C3', 'E3', 'G3', 'B3'], ['B2', 'D#3', 'A3', 'C4'],
    ]
    roots = ['E2', 'E2', 'A1', 'A1', 'D2', 'B1', 'C2', 'B1']
    for bar in range(40):
        b0 = bar * 4
        ci = bar % 8
        sect = bar // 8  # 0 intro, 1 theme, 2 theme+, 3 breakdown/build, 4 theme out
        # --- drums
        if not (sect == 3 and bar % 8 >= 4):
            tr.drum(b0, kick(1.0), 0.75)
            tr.drum(b0 + 1.5, kick(0.7), 0.55)
            tr.drum(b0 + 2.5, kick(0.85), 0.6)
            tr.drum(b0 + 1, snare(1.0), 0.72)
            tr.drum(b0 + 3, snare(1.0), 0.78)
            if bar % 4 == 3:
                tr.drum(b0 + 3.5, snare(0.6), 0.45)
                tr.drum(b0 + 3.75, snare(0.7), 0.5)
        for s in range(8):
            tr.drum(b0 + s * 0.5, hat(1.0 if s % 2 == 1 else 0.55, open_=(s == 7 and bar % 2 == 0)), 0.62, pan=0.3)
        if sect >= 1 and bar % 2 == 0:
            tr.drum(b0 + 1.75, clap(0.8), 0.32, pan=-0.25)
        if bar % 8 == 7:
            for i, f0 in enumerate((160, 130, 100, 80)):
                tr.drum(b0 + 3.0 + i * 0.25, tom(f0, 0.9 - i * 0.1), 0.55, pan=-0.3 + i * 0.2)
        # --- bass: syncopated 16th funk line
        r = roots[ci]
        fifth = r
        # build a walking/slapping pattern from the root and its neighbours
        def shift(n, semi):
            f = freq(n) * 2 ** (semi / 12.0)
            midi = int(round(69 + 12 * np.log2(f / 440.0)))
            names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
            return f"{names[midi % 12]}{midi // 12 - 1}"
        pat = [(0.0, 0.45, 0, 0.95), (0.75, 0.2, 0, 0.6), (1.25, 0.2, 12, 0.7), (1.5, 0.3, 0, 0.8), (2.0, 0.2, 3, 0.65),
               (2.25, 0.2, 0, 0.7), (2.75, 0.2, 7, 0.7), (3.0, 0.3, 12, 0.75), (3.5, 0.2, 10, 0.65), (3.75, 0.2, 7, 0.6)]
        if sect == 0:
            pat = [(0.0, 0.45, 0, 0.9), (1.5, 0.3, 0, 0.7), (2.5, 0.3, 12, 0.75), (3.5, 0.25, 7, 0.65)]
        for (off, dur, semi, v) in pat:
            tr.note(b0 + off, dur, bass, shift(r, semi), v, 0.95)
        # --- comping: e-piano stabs + funk guitar chops
        ch = chords[ci]
        for (off, dur, v) in ((0.0, 0.35, 0.75), (0.75, 0.2, 0.6), (1.5, 0.3, 0.7), (2.25, 0.2, 0.6), (3.0, 0.35, 0.7)):
            tr.chord(b0 + off, dur, epiano, ch, v, 0.78, spread=0.6)
        if sect >= 1:
            for (off, v) in ((0.5, 0.6), (1.0, 0.5), (1.75, 0.65), (2.5, 0.6), (3.25, 0.55)):
                tr.chord(b0 + off, 0.18, guitar, ch[1:4], v, 0.72, spread=0.8)
        # --- pad / strings bed
        if sect in (1, 2, 3, 4):
            tr.chord(b0, 4.0, pad, ch[:4], 0.45, 0.5)
        if sect in (2, 4):
            tr.chord(b0, 4.0, strings, [ch[0], ch[2], ch[4] if len(ch) > 4 else ch[3]], 0.42, 0.55)
        # --- lead melody (theme)
        if sect in (1, 2, 4) or (sect == 3 and bar % 8 < 4):
            m = {
                0: [(0.0, 'B4', 0.5), (0.5, 'D5', 0.5), (1.0, 'E5', 0.75), (1.75, 'F#5', 0.5), (2.25, 'E5', 0.5), (2.75, 'D5', 0.5), (3.25, 'B4', 0.6)],
                1: [(0.0, 'A4', 0.5), (0.75, 'B4', 0.5), (1.25, 'D5', 1.0), (2.5, 'B4', 0.5), (3.0, 'A4', 0.9)],
                2: [(0.0, 'C#5', 0.5), (0.5, 'E5', 0.5), (1.0, 'G5', 0.9), (1.75, 'F#5', 0.5), (2.25, 'E5', 0.5), (2.75, 'C#5', 0.5), (3.25, 'A4', 0.6)],
                3: [(0.0, 'B4', 0.5), (0.75, 'C#5', 0.5), (1.25, 'E5', 1.0), (2.5, 'D5', 0.5), (3.0, 'C#5', 0.9)],
                4: [(0.0, 'F#5', 0.75), (0.75, 'A5', 0.5), (1.25, 'F#5', 0.5), (1.75, 'E5', 0.5), (2.25, 'D5', 0.5), (2.75, 'F#5', 0.75), (3.5, 'A5', 0.5)],
                5: [(0.0, 'F#5', 0.5), (0.5, 'D5', 0.5), (1.0, 'B4', 0.75), (1.75, 'D5', 0.5), (2.25, 'F#5', 0.5), (2.75, 'A5', 0.75), (3.5, 'F#5', 0.5)],
                6: [(0.0, 'E5', 0.75), (0.75, 'G5', 0.5), (1.25, 'E5', 0.5), (1.75, 'D5', 0.5), (2.25, 'C5', 0.5), (2.75, 'E5', 0.75), (3.5, 'G5', 0.5)],
                7: [(0.0, 'F#5', 0.5), (0.5, 'D#5', 0.5), (1.0, 'C5', 0.5), (1.5, 'B4', 0.5), (2.0, 'A4', 0.5), (2.5, 'B4', 0.5), (3.0, 'D#5', 0.75), (3.5, 'F#5', 0.5)],
            }[ci]
            inst = lead if sect != 3 else epiano
            for (off, nt, dur) in m:
                tr.note(b0 + off, dur, inst, nt, 0.66, 0.85, pan=-0.1)
            if sect in (2, 4):
                for (off, nt, dur) in m:
                    tr.note(b0 + off + 0.03, dur, brass, nt, 0.55, 0.7, pan=0.25)
        if sect == 3 and bar % 8 >= 4:
            # breakdown: organ swells + rising snare roll into the return
            tr.chord(b0, 4.0, organ, ch[:4], 0.6, 0.7)
            for s in range(16):
                tr.drum(b0 + s * 0.25, snare(0.35 + 0.04 * s), 0.4 + 0.02 * s, pan=-0.1 + s * 0.03)
    tr.drum(0, crash(0.9), 0.5, pan=-0.3)
    tr.drum(8 * 4, crash(0.9), 0.5, pan=0.3)
    tr.drum(16 * 4, crash(0.9), 0.5, pan=-0.3)
    tr.drum(32 * 4, crash(1.0), 0.55, pan=0.3)
    save_wav(os.path.join(MUSIC, 'frostfall.wav'), tr.finish())


def make_boss() -> None:
    """'Seal the Deal' — 160 BPM, 32 bars (48 s), dramatic strings/brass + funk bass, D minor."""
    tr = Track(160, 32)
    tr.swing = 0.0
    # 8-bar cycle: Dm | Dm | Bb | C | Dm | F | Gm | A7
    chords = [
        ['D3', 'F3', 'A3', 'D4'], ['D3', 'F3', 'A3', 'D4'], ['A#2', 'D3', 'F3', 'A#3'], ['C3', 'E3', 'G3', 'C4'],
        ['D3', 'F3', 'A3', 'D4'], ['F2', 'A2', 'C3', 'F3'], ['G2', 'A#2', 'D3', 'G3'], ['A2', 'C#3', 'E3', 'G3'],
    ]
    roots = ['D2', 'D2', 'A#1', 'C2', 'D2', 'F1', 'G1', 'A1']
    for bar in range(32):
        b0 = bar * 4
        ci = bar % 8
        sect = bar // 8
        # --- drums: punchy, double-time feel
        tr.drum(b0, kick(1.0), 0.85)
        tr.drum(b0 + 1.5, kick(0.8), 0.65)
        tr.drum(b0 + 2.0, kick(0.9), 0.7)
        tr.drum(b0 + 2.75, kick(0.7), 0.55)
        tr.drum(b0 + 1, snare(1.0), 0.8)
        tr.drum(b0 + 3, snare(1.0), 0.85)
        if bar % 4 == 3:
            tr.drum(b0 + 3.5, snare(0.6), 0.5)
            tr.drum(b0 + 3.75, tom(150, 0.9), 0.55, pan=0.2)
        for s in range(16):
            if s % 4 == 2:
                tr.drum(b0 + s * 0.25, hat(1.0, open_=True), 0.55, pan=0.3)
            elif s % 2 == 1:
                tr.drum(b0 + s * 0.25, hat(0.6), 0.5, pan=0.3)
        # --- funk bass 16ths
        r = roots[ci]
        def shift(n, semi):
            f = freq(n) * 2 ** (semi / 12.0)
            midi = int(round(69 + 12 * np.log2(f / 440.0)))
            names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
            return f"{names[midi % 12]}{midi // 12 - 1}"
        for (off, dur, semi, v) in ((0.0, 0.4, 0, 1.0), (0.5, 0.2, 0, 0.65), (0.75, 0.2, 12, 0.7), (1.25, 0.2, 0, 0.7),
                                    (1.75, 0.2, 10, 0.65), (2.0, 0.4, 0, 0.9), (2.5, 0.2, 12, 0.7), (2.75, 0.2, 0, 0.7),
                                    (3.25, 0.2, 7, 0.7), (3.5, 0.2, 10, 0.7), (3.75, 0.2, 12, 0.75)):
            tr.note(b0 + off, dur, bass, shift(r, semi), v, 0.95)
        # --- orchestral: driving staccato strings ostinato + sustained brass
        ch = chords[ci]
        for s in range(8):
            tr.chord(b0 + s * 0.5, 0.25, strings, ch, 0.62 if s % 2 == 0 else 0.48, 0.62, spread=0.55)
        tr.chord(b0, 4.0, strings, [c for c in ch], 0.42, 0.5, spread=0.9)
        tr.chord(b0, 2.0, brass, [shift(ch[0], 12), shift(ch[2], 12)], 0.58, 0.75, spread=0.3)
        tr.chord(b0 + 2.5, 1.25, brass, [shift(ch[1], 12), shift(ch[3], 12)], 0.5, 0.7, spread=0.3)
        # --- heroic / danger motif on lead + brass
        motif = {
            0: [(0.0, 'D5', 0.75), (0.75, 'F5', 0.25), (1.0, 'A5', 0.75), (1.75, 'G5', 0.25), (2.0, 'F5', 0.5), (2.5, 'E5', 0.5), (3.0, 'D5', 0.75)],
            1: [(0.0, 'D5', 0.5), (0.5, 'F5', 0.5), (1.0, 'A5', 0.5), (1.5, 'A#5', 1.0), (2.5, 'A5', 0.5), (3.0, 'F5', 0.75)],
            2: [(0.0, 'A#4', 0.75), (0.75, 'D5', 0.25), (1.0, 'F5', 0.75), (1.75, 'E5', 0.25), (2.0, 'D5', 0.5), (2.5, 'C5', 0.5), (3.0, 'D5', 0.75)],
            3: [(0.0, 'E5', 0.5), (0.5, 'G5', 0.5), (1.0, 'C6', 0.75), (1.75, 'A#5', 0.25), (2.0, 'G5', 0.5), (2.5, 'E5', 0.5), (3.0, 'C5', 0.75)],
            4: [(0.0, 'D5', 0.75), (0.75, 'F5', 0.25), (1.0, 'A5', 0.75), (1.75, 'A#5', 0.25), (2.0, 'A5', 0.5), (2.5, 'G5', 0.5), (3.0, 'F5', 0.75)],
            5: [(0.0, 'A5', 0.75), (0.75, 'G5', 0.25), (1.0, 'F5', 0.75), (1.75, 'E5', 0.25), (2.0, 'F5', 0.5), (2.5, 'G5', 0.5), (3.0, 'A5', 0.75)],
            6: [(0.0, 'A#5', 0.75), (0.75, 'A5', 0.25), (1.0, 'G5', 0.75), (1.75, 'F5', 0.25), (2.0, 'D5', 0.5), (2.5, 'F5', 0.5), (3.0, 'G5', 0.75)],
            7: [(0.0, 'A5', 0.5), (0.5, 'G5', 0.5), (1.0, 'E5', 0.5), (1.5, 'C#5', 0.5), (2.0, 'E5', 0.5), (2.5, 'A5', 0.5), (3.0, 'C#6', 0.5), (3.5, 'E6', 0.5)],
        }[ci]
        if sect in (1, 2, 3):
            for (off, nt, dur) in motif:
                tr.note(b0 + off, dur, lead, nt, 0.62, 0.82, pan=-0.15)
                if sect >= 2:
                    tr.note(b0 + off, dur, brass, nt, 0.6, 0.85, pan=0.15)
        if sect == 0:
            # lighter intro: organ + timpani-like toms stabs
            tr.chord(b0, 4.0, organ, ch, 0.55, 0.75)
    tr.drum(0, crash(0.9), 0.5, pan=-0.3)
    tr.drum(8 * 4, crash(1.0), 0.6, pan=0.3)
    tr.drum(16 * 4, crash(1.0), 0.6, pan=-0.3)
    tr.drum(24 * 4, crash(1.0), 0.6, pan=0.3)
    save_wav(os.path.join(MUSIC, 'boss.wav'), tr.finish())


def make_intro() -> None:
    """'The Missing Pebbles' — 100 BPM, 8 bars (19.2 s), playful mystery (D minor, pizzicato feel)."""
    tr = Track(100, 8)
    tr.swing = 0.25
    chords = [
        ['D3', 'F3', 'A3', 'C4'], ['D3', 'F3', 'A3', 'C4'], ['G3', 'A#3', 'D4', 'F4'], ['G3', 'A#3', 'D4', 'F4'],
        ['A#2', 'D3', 'F3', 'A3'], ['A2', 'C#3', 'E3', 'G3'], ['D3', 'F3', 'A3', 'C4'], ['A2', 'C#3', 'E3', 'A#3'],
    ]
    roots = ['D2', 'D2', 'G2', 'G2', 'A#1', 'A1', 'D2', 'A1']
    for bar in range(8):
        b0 = bar * 4
        ch = chords[bar]
        # sneaky pizzicato bass (staccato 8ths with rests)
        r = roots[bar]
        for (off, v) in ((0.0, 0.9), (1.0, 0.7), (1.5, 0.6), (2.5, 0.8), (3.0, 0.6)):
            tr.note(b0 + off, 0.22, bass, r, v, 0.9)
        # celesta-like epiano melody (question/answer phrasing)
        mel = [
            [(0.0, 'A4', 0.5), (0.5, 'D5', 0.5), (1.0, 'F5', 0.5), (2.0, 'E5', 0.5), (2.5, 'D5', 0.5), (3.0, 'A4', 0.75)],
            [(0.0, 'B4', 0.5), (0.5, 'C5', 0.5), (1.0, 'D5', 0.75), (2.5, 'F5', 0.5), (3.0, 'E5', 0.75)],
            [(0.0, 'D5', 0.5), (0.5, 'G5', 0.5), (1.0, 'A#5', 0.5), (2.0, 'A5', 0.5), (2.5, 'G5', 0.5), (3.0, 'D5', 0.75)],
            [(0.0, 'F5', 0.5), (0.5, 'E5', 0.5), (1.0, 'D5', 0.75), (2.5, 'C5', 0.5), (3.0, 'A4', 0.75)],
            [(0.0, 'D5', 0.5), (0.5, 'F5', 0.5), (1.0, 'A5', 0.5), (2.0, 'G5', 0.5), (2.5, 'F5', 0.5), (3.0, 'D5', 0.75)],
            [(0.0, 'E5', 0.5), (0.5, 'G5', 0.5), (1.0, 'A5', 0.75), (2.0, 'G5', 0.5), (2.5, 'E5', 0.5), (3.0, 'C#5', 0.75)],
            [(0.0, 'A4', 0.5), (0.5, 'D5', 0.5), (1.0, 'F5', 0.5), (2.0, 'E5', 0.5), (2.5, 'D5', 0.5), (3.0, 'A4', 0.75)],
            [(0.0, 'C#5', 0.5), (0.5, 'E5', 0.5), (1.0, 'A5', 0.5), (2.0, 'A#5', 0.5), (2.5, 'A5', 0.5), (3.0, 'E5', 1.0)],
        ][bar]
        for (off, nt, dur) in mel:
            tr.note(b0 + off, dur, epiano, nt, 0.72, 0.95, pan=-0.1)
            if bar >= 4:
                tr.note(b0 + off, dur, organ, nt, 0.4, 0.55, pan=0.2)
        # pad & light percussion
        tr.chord(b0, 4.0, pad, ch, 0.5, 0.6)
        tr.drum(b0 + 1, hat(0.8), 0.55, pan=0.25)
        tr.drum(b0 + 3, hat(0.8), 0.55, pan=0.25)
        tr.drum(b0 + 2, kick(0.6), 0.4)
        if bar >= 4:
            tr.drum(b0 + 1.5, snare(0.5), 0.35)
            tr.drum(b0 + 3.5, snare(0.6), 0.4)
        if bar == 7:
            tr.chord(b0 + 2.0, 2.0, organ, ['A2', 'C#3', 'E3', 'A3'], 0.6, 0.6)
    save_wav(os.path.join(MUSIC, 'intro.wav'), tr.finish(0.8))


def make_victory() -> None:
    """'Cool as Ice' — short triumphant fanfare (F major), ~6 s, not looped."""
    tr = Track(132, 4, beats_per_bar=4, )
    # fanfare chords: F  F  Bb  C -> F
    seq = [(0, 1.0, ['F3', 'A3', 'C4', 'F4']), (1.0, 0.5, ['F3', 'A3', 'C4', 'F4']), (1.5, 0.5, ['F3', 'A3', 'C4', 'A4']),
           (2.0, 1.5, ['A#2', 'D3', 'F3', 'A#3', 'D4']), (3.5, 0.5, ['C3', 'E3', 'G3', 'C4']),
           (4.0, 1.5, ['C3', 'E3', 'G3', 'C4', 'E4']), (5.5, 0.5, ['C3', 'E3', 'G3', 'C4']),
           (6.0, 3.6, ['F2', 'C3', 'F3', 'A3', 'C4', 'F4'])]
    for (b, dur, ch) in seq:
        tr.chord(b, dur, brass, [c for c in ch], 0.7, 0.85)
        tr.chord(b, dur, strings, ch, 0.55, 0.6)
    mel = [(0, 'A4', 0.5), (0.5, 'C5', 0.5), (1.0, 'F5', 0.5), (1.5, 'A5', 0.5), (2.0, 'A#5', 1.0), (3.0, 'A5', 0.5), (3.5, 'G5', 0.5),
           (4.0, 'G5', 0.75), (4.75, 'E5', 0.25), (5.0, 'G5', 0.5), (5.5, 'C6', 0.5), (6.0, 'F6', 3.4)]
    for (b, nt, dur) in mel:
        tr.note(b, dur, lead, nt, 0.7, 0.9)
        tr.note(b, dur, brass, nt, 0.6, 0.7, pan=0.2)
    for b in range(0, 6):
        tr.drum(b, kick(0.9), 0.6)
        tr.drum(b + 0.5, snare(0.6), 0.4)
    tr.drum(6, crash(1.0), 0.8)
    tr.drum(6, kick(1.0), 0.8)
    tr.note(6, 3.5, bass, 'F1', 0.9, 0.9)
    tr.finish()
    save_wav(os.path.join(MUSIC, 'victory.wav'), tr.finish(0.86))


def make_gameover() -> None:
    """'Slippery Situation' — comedic descending jazz sting, ~4.5 s."""
    tr = Track(112, 2)
    for i, (nt, b) in enumerate((('D4', 0.0), ('C#4', 0.5), ('C4', 1.0), ('B3', 1.5), ('A#3', 2.0), ('A3', 3.4))):
        tr.note(b, 0.4 if i < 5 else 3.2, brass, nt, 0.7, 0.9, pan=-0.1 + i * 0.04)
        tr.note(b, 0.4 if i < 5 else 3.2, epiano, nt, 0.65, 0.85)
    for (b, ch) in ((0.0, ['D3', 'F3', 'A3', 'C4']), (1.5, ['C#3', 'F3', 'G3', 'B3']), (2.0, ['C3', 'E3', 'G3', 'A#3']), (3.4, ['A2', 'C3', 'E3', 'G3'])):
        tr.chord(b, 0.45 if b < 3 else 3.0, organ, ch, 0.55, 0.8)
    tr.note(0, 0.6, bass, 'D2', 0.9, 0.9)
    tr.note(1.0, 0.6, bass, 'C#2', 0.8, 0.9)
    tr.note(2.0, 0.6, bass, 'C2', 0.8, 0.9)
    tr.note(3.4, 3.0, bass, 'A1', 0.8, 0.9)
    tr.drum(0.0, tom(130, 0.8), 0.6)
    tr.drum(0.5, tom(115, 0.8), 0.6)
    tr.drum(1.0, tom(100, 0.8), 0.6)
    tr.drum(1.5, tom(85, 0.9), 0.6)
    tr.drum(3.4, crash(0.8), 0.5)
    save_wav(os.path.join(MUSIC, 'gameover.wav'), tr.finish(0.84))


# -----------------------------------------------------------------------------
# SFX (mono 16-bit 32 kHz, short)
# -----------------------------------------------------------------------------
def sweep(f0: float, f1: float, dur: float, wave_kind='sine', curve=1.0) -> np.ndarray:
    t = tvec(dur)
    k = (t / dur) ** curve
    f = f0 + (f1 - f0) * k
    ph = 2 * np.pi * np.cumsum(f) / SR
    if wave_kind == 'sine':
        return np.sin(ph).astype(np.float32)
    if wave_kind == 'square':
        return np.tanh(np.sin(ph) * 4).astype(np.float32)
    if wave_kind == 'tri':
        return (2 / np.pi) * np.arcsin(np.sin(ph)).astype(np.float32)
    return np.tanh(np.sin(ph) * 2.4).astype(np.float32)


def nz(dur: float) -> np.ndarray:
    return RNG.standard_normal(int(dur * SR)).astype(np.float32)


def dec(dur: float, decay: float) -> np.ndarray:
    return np.exp(-tvec(dur) * decay).astype(np.float32)


def env(n: int, a=0.004, r=0.02) -> np.ndarray:
    e = np.ones(n, dtype=np.float32)
    an, rn = max(1, int(a * SR)), max(1, int(r * SR))
    e[:an] *= np.linspace(0, 1, an)
    e[-rn:] *= np.linspace(1, 0, rn)
    return e



def sp(gen) -> np.ndarray:
    """Sum a generator of variable-length arrays (zero-padded to the longest)."""
    items = list(gen)
    n = max(len(a) for a in items)
    out = np.zeros(n, dtype=np.float32)
    for a in items:
        out[: len(a)] += a
    return out



def padto(x: np.ndarray, n: int) -> np.ndarray:
    """Pad or trim an array to exactly n samples."""
    if len(x) >= n:
        return x[:n]
    return np.concatenate([x, np.zeros(n - len(x), dtype=np.float32)])


def sfx(name: str, x: np.ndarray, gain=0.8) -> None:
    x = np.asarray(x, dtype=np.float32)
    m = float(np.max(np.abs(x))) or 1.0
    x = x / m * gain
    pcm = (np.clip(x, -1, 1) * 32767).astype('<i2')
    path = os.path.join(SOUNDS, name + '.wav')
    os.makedirs(SOUNDS, exist_ok=True)
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def make_sfx() -> None:
    print('Generating SFX ...')
    # movement
    d = 0.16; sfx('jump', sweep(360, 760, d, 'sine', 0.6) * dec(d, 14) * 0.9 + nz(d) * dec(d, 60) * 0.08)
    d = 0.12; sfx('land', sweep(160, 70, d, 'sine', 0.5) * dec(d, 26) + nz(d) * dec(d, 70) * 0.35)
    d = 0.22; sfx('dive', sweep(700, 220, d, 'sine', 0.7) * dec(d, 9) + nz(d) * dec(d, 30) * 0.15)
    d = 0.45; sfx('splash', nz(d) * dec(d, 9) * 0.8 + sweep(300, 120, d, 'sine', 0.3) * dec(d, 12) * 0.4)
    d = 0.25; sfx('exit_water', sweep(240, 900, d, 'sine', 0.5) * dec(d, 10) + nz(d) * dec(d, 24) * 0.25)
    d = 0.40; sfx('slide_start', (nz(d) * 0.6 + sweep(500, 900, d, 'saw', 0.4) * 0.25) * dec(d, 7) * env(len(tvec(d)), 0.01, 0.08))
    d = 0.20; sfx('skid', nz(d) * dec(d, 16) * 0.8 + sweep(900, 500, d, 'tri', 0.5) * 0.3 * dec(d, 12))
    d = 0.10; sfx('bump', sweep(180, 90, d, 'tri', 0.6) * dec(d, 34) + nz(d) * dec(d, 90) * 0.3)
    d = 0.10; sfx('detach', sweep(420, 300, d, 'sine', 0.6) * dec(d, 24) + nz(d) * dec(d, 60) * 0.12)
    # collectibles / progress
    d = 0.22; sfx('gem', (sweep(1320, 1320, d, 'sine') * 0.6 + sweep(1980, 1980, d, 'sine') * 0.35 + sweep(2640, 2640, d, 'sine') * 0.15) * dec(d, 16) * env(len(tvec(d)), 0.003, 0.03))
    d = 0.35; sfx('health', sweep(660, 990, d, 'sine', 0.4) * 0.6 * dec(d, 8) + sweep(880, 1320, d, 'sine', 0.4) * 0.4 * dec(d, 8) * env(len(tvec(d)), 0.005, 0.05))
    d = 0.45; sfx('extra_life', padto(sp(np.pad(sweep(f, f, 0.14, 'sine') * dec(0.14, 12), (int(i * 0.1 * SR), 0)) for i, f in enumerate((660, 880, 1100, 1320))), int(d * SR)) * 0.9)
    d = 0.6; sfx('checkpoint', padto(sp(np.pad((sweep(f, f, 0.35, 'sine') * 0.5 + sweep(f * 2, f * 2, 0.35, 'sine') * 0.2) * dec(0.35, 6), (int(i * 0.12 * SR), 0)) for i, f in enumerate((523.25, 659.25, 783.99, 1046.5))), int(d * SR)))
    # damage / death
    d = 0.35; sfx('hurt', sweep(520, 180, d, 'square', 0.6) * dec(d, 9) * 0.7 + nz(d) * dec(d, 28) * 0.3)
    d = 0.7; sfx('death', sweep(420, 90, d, 'saw', 0.8) * dec(d, 5) * 0.8 + sweep(200, 60, d, 'tri', 0.8) * dec(d, 4) * 0.5)
    d = 0.4; sfx('respawn', sweep(220, 660, d, 'sine', 0.5) * dec(d, 6) * 0.8 + sweep(330, 990, d, 'sine', 0.5) * dec(d, 7) * 0.3)
    # enemies
    d = 0.28; sfx('telegraph', sweep(880, 880, d, 'square') * 0.45 * dec(d, 7) * env(len(tvec(d)), 0.004, 0.03) + sweep(660, 660, d, 'sine') * 0.4 * dec(d, 6))
    d = 0.35; sfx('enemy_defeat', sweep(900, 240, d, 'saw', 0.5) * dec(d, 9) * 0.7 + nz(d) * dec(d, 16) * 0.35)
    d = 0.22; sfx('enemy_hurt', sweep(300, 500, d, 'tri', 0.5) * dec(d, 12))
    # hazards
    d = 0.4; sfx('icicle_telegraph', nz(d) * dec(d, 22) * 0.45 + sweep(1800, 1500, d, 'sine', 0.3) * 0.15 * (np.sin(2 * np.pi * 28 * tvec(d)) > 0))
    d = 0.3; sfx('icicle_fall', sweep(1400, 500, d, 'sine', 0.4) * 0.25 * dec(d, 6) + nz(d) * 0.25 * dec(d, 10))
    d = 0.4; sfx('icicle_shatter', nz(d) * dec(d, 14) * 0.9 + padto(sp(np.pad(sweep(f, f, 0.12, 'sine') * dec(0.12, 20) * 0.3, (int(i * 0.03 * SR), 0)) for i, f in enumerate((2200, 3100, 2700, 3900))), int(d * SR)) * 0.5)
    d = 0.4; sfx('machine_slam', sweep(140, 50, d, 'sine', 0.4) * dec(d, 12) * 1.0 + nz(d) * dec(d, 30) * 0.45)
    d = 0.25; sfx('collapse_crack', nz(d) * dec(d, 26) * 0.7 + padto(sp(np.pad(nz(0.04) * dec(0.04, 60), (int(i * 0.05 * SR), 0)) for i in range(4)), int(d * SR)) * 0.6)
    d = 0.55; sfx('collapse_break', nz(d) * dec(d, 8) * 0.75 + sweep(220, 60, d, 'tri', 0.5) * dec(d, 7) * 0.6)
    d = 0.3; sfx('collapse_respawn', padto(sp(np.pad(sweep(f, f, 0.15, 'sine') * dec(0.15, 10) * 0.5, (int(i * 0.06 * SR), 0)) for i, f in enumerate((523, 784, 1046))), int(d * SR)))
    # chase / boss
    d = 0.5; sfx('chase_warn', sweep(140, 120, d, 'saw', 0.2) * dec(d, 5) * 0.5 + nz(d) * dec(d, 12) * 0.15 * (np.sin(2 * np.pi * 18 * tvec(d)) > 0))
    d = 0.3; sfx('snow_burst', nz(d) * dec(d, 12) * 0.8 + sweep(320, 120, d, 'sine', 0.5) * dec(d, 10) * 0.45)
    d = 0.35; sfx('boss_tell', sweep(196, 392, d, 'saw', 1.5) * 0.6 * dec(d, 4) + sweep(98, 196, d, 'square', 1.5) * 0.3 * dec(d, 4))
    d = 0.3; sfx('boss_attack', nz(d) * dec(d, 10) * 0.55 + sweep(600, 140, d, 'saw', 0.5) * dec(d, 8) * 0.55)
    d = 0.5; sfx('boss_land', sweep(120, 40, d, 'sine', 0.4) * dec(d, 9) * 1.0 + nz(d) * dec(d, 15) * 0.6)
    d = 0.4; sfx('boss_hit', sweep(260, 880, d, 'square', 0.5) * dec(d, 8) * 0.55 + nz(d) * dec(d, 22) * 0.45 + sweep(1320, 1760, d, 'sine', 0.5) * dec(d, 6) * 0.35)
    d = 0.2; sfx('boss_block', sweep(150, 110, d, 'square', 0.5) * dec(d, 20) * 0.6 + nz(d) * dec(d, 55) * 0.4)
    d = 1.1; sfx('boss_defeat', sweep(880, 110, d, 'saw', 0.7) * dec(d, 3.5) * 0.6 + nz(d) * dec(d, 5) * 0.6 * env(len(tvec(d)), 0.02, 0.4) + sweep(440, 55, d, 'square', 0.7) * dec(d, 3) * 0.35)
    d = 0.6; sfx('boss_charge', sweep(90, 260, d, 'saw', 1.4) * dec(d, 3) * 0.6 + nz(d) * dec(d, 16) * 0.2)
    d = 0.25; sfx('boss_volley', sweep(500, 1200, d, 'sine', 0.5) * dec(d, 9) * 0.7)
    d = 0.4; sfx('snowball_warn', sweep(700, 700, d, 'sine') * 0.4 * dec(d, 6) * env(len(tvec(d)), 0.004, 0.04) + sweep(1050, 1050, d, 'sine') * 0.25 * dec(d, 8))
    # flow / UI
    d = 1.1; sfx('finish', padto(sp(np.pad((sweep(f, f, 0.55, 'sine') * 0.5 + sweep(f * 2, f * 2, 0.55, 'sine') * 0.2) * dec(0.55, 4), (int(i * 0.11 * SR), 0)) for i, f in enumerate((392, 523.25, 659.25, 783.99, 1046.5))), int(d * SR)))
    d = 1.0; sfx('arena', sweep(70, 55, d, 'saw', 0.3) * dec(d, 2.5) * 0.7 + sweep(440, 440, d, 'square', 0.1) * 0.25 * dec(d, 3) + nz(d) * dec(d, 6) * 0.25)
    d = 0.2; sfx('hint', sweep(1046, 1318, d, 'sine', 0.6) * dec(d, 10) * 0.8)
    d = 0.5; sfx('results', padto(sp(np.pad((sweep(f, f, 0.3, 'sine') * 0.4 + sweep(f * 0.5, f * 0.5, 0.3, 'sine') * 0.4) * dec(0.3, 6), (int(i * 0.09 * SR), 0)) for i, f in enumerate((523.25, 659.25, 783.99, 1046.5))), int(d * SR)))
    d = 0.6; sfx('gameover', sweep(392, 196, d, 'saw', 0.6) * dec(d, 4) * 0.6 + sweep(130, 92, d, 'square', 0.6) * dec(d, 3) * 0.4)
    d = 0.05; sfx('ui_move', sweep(880, 880, d, 'sine') * dec(d, 40) * 0.9)
    d = 0.12; sfx('ui_select', sweep(660, 1320, d, 'sine', 0.7) * dec(d, 18) * 0.9)
    d = 0.12; sfx('ui_back', sweep(880, 440, d, 'sine', 0.7) * dec(d, 18) * 0.9)
    d = 0.14; sfx('pause', sweep(520, 390, d, 'tri', 0.5) * dec(d, 14) * 0.9)
    print('  wrote SFX files')


def main() -> None:
    print('Generating original music + SFX into', MUSIC)
    make_title()
    make_frostfall()
    make_boss()
    make_intro()
    make_victory()
    make_gameover()
    make_sfx()
    print('Done.')


if __name__ == '__main__':
    main()
