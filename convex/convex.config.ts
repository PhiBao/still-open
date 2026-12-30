import { defineApp } from "convex/server";
import { v } from "convex/values";
import staticHosting from "@convex-dev/static-hosting/convex.config";

const app = defineApp({
  env: {
    APP_ORIGIN: v.optional(v.string()),
    BUILD_REVISION: v.optional(v.string()),
    SPEECH_ENABLED: v.optional(v.string()),
    SPEECH_MAX_SECONDS: v.optional(v.string()),
    SPEECH_BUDGET_MICRO_USD: v.optional(v.string()),
    SPEECH_MAX_MICRO_USD_PER_REQUEST: v.optional(v.string()),
    DEEPGRAM_API_KEY: v.optional(v.string()),
  },
});

app.use(staticHosting); // Keep exact /api routes at the root; register the catch-all in http.ts.

export default app;
