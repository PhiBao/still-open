import { useEffect, useRef, useState } from "react";
import type { Role } from "../shared/types";
import { convertRecordingToWav, preferredMimeType, recordingSupported } from "./audio";

interface SpeechCaptureProps {
  locator: string;
  role: Role;
  onText: (text: string) => void;
}

type Phase = "idle" | "recording" | "encoding" | "preview" | "uploading";

export function SpeechCapture({ locator, role, onText }: SpeechCaptureProps) {
  const [health, setHealth] = useState<"checking" | "enabled" | "disabled">("checking");
  const [supported, setSupported] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const wavRef = useRef<ArrayBuffer | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSupported(recordingSupported());
    fetch("/api/health", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => (await response.json()) as { speechEnabled?: boolean })
      .then((payload) => {
        if (!cancelled) setHealth(payload.speechEnabled ? "enabled" : "disabled");
      })
      .catch(() => {
        if (!cancelled) setHealth("disabled");
      });
    return () => {
      cancelled = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  function cleanupStream() {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
  }

  function clearPreview() {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewUrl(null);
    wavRef.current = null;
    setSeconds(0);
  }

  async function startRecording() {
    setError(null);
    setStatus(null);
    clearPreview();
    if (!supported) {
      setError("This browser cannot record audio. Type the question instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      const mimeType = preferredMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        cleanupStream();
        setPhase("encoding");
        try {
          const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || "audio/webm" });
          const wav = await convertRecordingToWav(blob);
          wavRef.current = wav;
          const url = URL.createObjectURL(blob);
          previewUrlRef.current = url;
          setPreviewUrl(url);
          setSeconds(Math.max(0, (wav.byteLength - 44) / (16_000 * 2)));
          setPhase("preview");
        } catch (conversionError) {
          setPhase("idle");
          setError(
            conversionError instanceof Error && conversionError.message === "The recording is too short."
              ? "That recording was too short. Try again or type the question instead."
              : "This browser could not prepare the recording. Type the question instead.",
          );
        }
      };
      setPhase("recording");
      recorder.start();
      timerRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 20_000);
    } catch {
      cleanupStream();
      setPhase("idle");
      setError("Microphone access was not available. You can type the question instead.");
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state === "recording") {
      recorder.stop();
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function discard() {
    cleanupStream();
    clearPreview();
    setPhase("idle");
    setError(null);
    setStatus(null);
  }

  async function transcribe() {
    if (!wavRef.current) return;
    setPhase("uploading");
    setError(null);
    setStatus(null);
    try {
      const response = await fetch("/api/speech", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "content-type": "audio/wav",
          "x-still-open-client": "web",
          "x-still-open-locator": locator,
          "x-still-open-role": role,
        },
        body: wavRef.current,
      });
      const payload = (await response.json()) as
        | { ok: true; transcript: string }
        | { ok: false; error?: { message?: string } };
      if (!response.ok || !payload.ok) {
        setPhase("preview");
        setError(payload.ok === false ? payload.error?.message ?? "Voice transcription failed. Type the question instead." : "Voice transcription failed. Type the question instead.");
        return;
      }
      clearPreview();
      setPhase("idle");
      onText(payload.transcript);
      setStatus("Check the words above. Edit the day or time if needed before sharing.");
    } catch {
      setPhase("preview");
      setError("Voice transcription could not be reached. Your recording is still here to try again, or type the question instead.");
    }
  }

  if (health === "checking") {
    return <p className="quiet">Checking voice availability…</p>;
  }
  if (health === "disabled" || supported === false) {
    return (
      <p className="quiet voice-unavailable">
        {health === "disabled"
          ? "Voice transcription is not enabled here. Type the question instead."
          : "This browser cannot record audio. Type the question instead."}
      </p>
    );
  }

  return (
    <div className="speech-capture">
      {phase === "idle" ? (
        <button type="button" className="button button-secondary" onClick={() => void startRecording()}>
          Speak one question
        </button>
      ) : null}
      {phase === "recording" ? (
        <div className="speech-live" role="status">
          <span className="live-dot" aria-hidden="true" />
          Listening… Say one fictional question. Stop when you finish.
          <button type="button" className="button button-primary" onClick={stopRecording}>
            Stop recording
          </button>
        </div>
      ) : null}
      {phase === "encoding" ? <p role="status">Preparing the recording…</p> : null}
      {phase === "preview" && previewUrl ? (
        <div className="speech-preview">
          <p>
            <strong>Check the recording first.</strong> Nothing has been sent yet.
          </p>
          <audio controls src={previewUrl} aria-label="Preview of your recorded question" />
          <p className="quiet">
            About {seconds.toFixed(1)} seconds. Up to 20 seconds; use only your own fictional wording and no other voices.
          </p>
          <div className="button-row">
            <button type="button" className="button button-primary" onClick={() => void transcribe()}>
              Transcribe this question
            </button>
            <button type="button" className="button button-secondary" onClick={discard}>
              Discard recording
            </button>
          </div>
        </div>
      ) : null}
      {phase === "uploading" ? <p role="status">Transcribing your question…</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {status ? <p className="state-note" role="status">{status}</p> : null}
      <p className="quiet">
        Voice uses Deepgram Nova-3 with opt-out requested. Only the shared words are saved. Recordings are not archived by Still Open.
      </p>
    </div>
  );
}
