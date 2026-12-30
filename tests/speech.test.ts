import { describe, expect, it } from "vitest";
import { encodeWav16k, validateWav16k, WAV_MAX_SECONDS } from "../shared/wav";

function tone(seconds: number): Float32Array {
  const samples = new Float32Array(Math.round(16_000 * seconds));
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = Math.sin((index / 16_000) * Math.PI * 2 * 220) * 0.2;
  }
  return samples;
}

describe("canonical speech upload format", () => {
  it("encodes and accepts a short 16 kHz mono 16-bit WAV", () => {
    const wav = encodeWav16k(tone(1.25));
    const result = validateWav16k(wav);
    expect(result).toEqual({ ok: true, seconds: 1.25 });
  });

  it("rejects more than twenty seconds without reading it as speech", () => {
    const wav = encodeWav16k(tone(WAV_MAX_SECONDS + 0.1));
    const result = validateWav16k(wav);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("20 seconds");
  });

  it("rejects a non-WAV body and a truncated header", () => {
    expect(validateWav16k(new TextEncoder().encode("not a recording").buffer).ok).toBe(false);
    expect(validateWav16k(new ArrayBuffer(20)).ok).toBe(false);
  });

  it("rejects a WAV with a different sample rate", () => {
    const wav = encodeWav16k(tone(0.5));
    const view = new DataView(wav);
    view.setUint32(24, 44_100, true);
    expect(validateWav16k(wav).ok).toBe(false);
  });
});
