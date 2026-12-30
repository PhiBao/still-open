export const WAV_SAMPLE_RATE = 16_000;
export const WAV_MAX_SECONDS = 20;
export const WAV_MAX_DATA_BYTES = WAV_SAMPLE_RATE * WAV_MAX_SECONDS * 2;

function ascii(view: DataView, offset: number, length: number): string {
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(view.getUint8(offset + index));
  }
  return value;
}

export function encodeWav16k(samples: Float32Array): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, WAV_SAMPLE_RATE, true);
  view.setUint32(28, WAV_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    const pcm = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    view.setInt16(44 + index * 2, pcm, true);
  }
  return buffer;
}

export function validateWav16k(
  buffer: ArrayBuffer,
): { ok: true; seconds: number } | { ok: false; message: string } {
  if (buffer.byteLength < 44) return { ok: false, message: "The recording is too short or incomplete." };
  const view = new DataView(buffer);
  if (ascii(view, 0, 4) !== "RIFF" || ascii(view, 8, 4) !== "WAVE") {
    return { ok: false, message: "That file is not a WAV recording." };
  }
  let offset = 12;
  let format: { audioFormat: number; channels: number; sampleRate: number; bits: number } | null = null;
  let dataBytes: number | null = null;
  while (offset + 8 <= buffer.byteLength) {
    const chunkId = ascii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkStart + chunkSize > buffer.byteLength) {
      return { ok: false, message: "The recording header is incomplete." };
    }
    if (chunkId === "fmt ") {
      if (chunkSize < 16) return { ok: false, message: "The recording format is not supported." };
      format = {
        audioFormat: view.getUint16(chunkStart, true),
        channels: view.getUint16(chunkStart + 2, true),
        sampleRate: view.getUint32(chunkStart + 4, true),
        bits: view.getUint16(chunkStart + 14, true),
      };
    } else if (chunkId === "data") {
      dataBytes = chunkSize;
      break;
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (!format || !dataBytes) return { ok: false, message: "The recording format is missing." };
  if (
    format.audioFormat !== 1 ||
    format.channels !== 1 ||
    format.sampleRate !== WAV_SAMPLE_RATE ||
    format.bits !== 16
  ) {
    return { ok: false, message: "Use a 16 kHz mono 16-bit WAV recording." };
  }
  if (dataBytes % 2 !== 0) return { ok: false, message: "The recording is incomplete." };
  if (dataBytes <= 0) return { ok: false, message: "No speech was recorded." };
  if (dataBytes > WAV_MAX_DATA_BYTES) {
    return { ok: false, message: `Keep each spoken question to ${WAV_MAX_SECONDS} seconds or less.` };
  }
  const seconds = dataBytes / (WAV_SAMPLE_RATE * 2);
  if (seconds < 0.25) return { ok: false, message: "The recording is too short to transcribe." };
  return { ok: true, seconds };
}
