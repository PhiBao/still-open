"use node";

import { v } from "convex/values";
import { env } from "./_generated/server";
import { internalAction } from "./_generated/server";

type SpeechResult =
  | { ok: true; transcript: string }
  | { ok: false; error: { code: string; message: string } };

export const transcribe = internalAction({
  args: {
    audio: v.bytes(),
    seconds: v.number(),
  },
  handler: async (_ctx, args): Promise<SpeechResult> => {
    const apiKey = env.DEEPGRAM_API_KEY;
    if (env.SPEECH_ENABLED !== "true" || !apiKey) {
      return {
        ok: false,
        error: {
          code: "speech-disabled",
          message: "Voice transcription is not enabled. Type the question instead.",
        },
      };
    }
    if (!Number.isFinite(args.seconds) || args.seconds <= 0 || args.seconds > 20) {
      return {
        ok: false,
        error: { code: "speech-invalid", message: "Keep each spoken question to 20 seconds or less." },
      };
    }
    try {
      const response = await fetch(
        "https://api.deepgram.com/v1/listen?model=nova-3&language=en&smart_format=true&mip_opt_out=true",
        {
          method: "POST",
          headers: {
            Authorization: `Token ${apiKey}`,
            "Content-Type": "audio/wav",
          },
          body: args.audio,
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!response.ok) {
        return {
          ok: false,
          error: {
            code: "speech-provider",
            message: "Voice transcription is unavailable right now. You can type the question instead.",
          },
        };
      }
      const payload = (await response.json()) as {
        results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> };
      };
      const transcript = payload.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
      if (!transcript) {
        return {
          ok: false,
          error: {
            code: "speech-empty",
            message: "No words were recognized. Try again or type the question instead.",
          },
        };
      }
      return { ok: true, transcript: transcript.slice(0, 500) };
    } catch {
      return {
        ok: false,
        error: {
          code: "speech-provider",
          message: "Voice transcription is unavailable right now. You can type the question instead.",
        },
      };
    }
  },
});
