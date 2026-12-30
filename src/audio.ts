import { encodeWav16k, WAV_SAMPLE_RATE } from "../shared/wav";

export function recordingSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined" &&
    typeof AudioContext !== "undefined" &&
    typeof OfflineAudioContext !== "undefined"
  );
}

export function preferredMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

export async function convertRecordingToWav(blob: Blob): Promise<ArrayBuffer> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const maxSamples = 20 * WAV_SAMPLE_RATE;
    const length = Math.min(Math.ceil(decoded.duration * WAV_SAMPLE_RATE), maxSamples);
    if (length < WAV_SAMPLE_RATE / 4) throw new Error("The recording is too short.");
    const offline = new OfflineAudioContext(1, length, WAV_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return encodeWav16k(rendered.getChannelData(0));
  } finally {
    await context.close().catch(() => undefined);
  }
}
