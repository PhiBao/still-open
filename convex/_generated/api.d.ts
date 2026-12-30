/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as checkpoints from "../checkpoints.js";
import type * as cleanup from "../cleanup.js";
import type * as commands from "../commands.js";
import type * as crons from "../crons.js";
import type * as decisions from "../decisions.js";
import type * as http from "../http.js";
import type * as inspect from "../inspect.js";
import type * as lib_turn from "../lib/turn.js";
import type * as speech from "../speech.js";
import type * as workflow from "../workflow.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  checkpoints: typeof checkpoints;
  cleanup: typeof cleanup;
  commands: typeof commands;
  crons: typeof crons;
  decisions: typeof decisions;
  http: typeof http;
  inspect: typeof inspect;
  "lib/turn": typeof lib_turn;
  speech: typeof speech;
  workflow: typeof workflow;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  staticHosting: import("@convex-dev/static-hosting/_generated/component.js").ComponentApi<"staticHosting">;
};
