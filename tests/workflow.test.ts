import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it } from "vitest";
import {
  DECISION_WORKFLOW_ID,
  REPLY_STEP,
  REVIEW_STEP,
  createDecisionEngine,
  readSnapshot,
  restoreStore,
} from "../convex/lib/turn";

async function startSuspended(runId: string, revisionId: string, earlierRevisionIds?: string[]) {
  const store = new InMemoryStore();
  const engine = createDecisionEngine(store);
  const run = await engine.workflow.createRun({ runId });
  const result = await run.start({ inputData: { revisionId, earlierRevisionIds } });
  expect(result.status).toBe("suspended");
  const snapshot = await readSnapshot(store, runId);
  expect(snapshot).not.toBeNull();
  return snapshot as Record<string, unknown>;
}

describe("Still Open's Mastra human-decision workflow", () => {
  it("suspends, restores in a fresh store, and requires a fresh answer after an old reply", async () => {
    const runId = "unit-historical";
    const firstSnapshot = await startSuspended(runId, "revision-2", ["revision-1"]);
    expect(firstSnapshot.suspendedPaths).toEqual({ [REPLY_STEP]: [0] });

    const restored = await restoreStore(runId, firstSnapshot);
    const secondEngine = createDecisionEngine(restored);
    const run = await secondEngine.workflow.createRun({ runId });
    const afterHistorical = await run.resume({
      step: REPLY_STEP,
      resumeData: { kind: "historical_yes", revisionId: "revision-1" },
    });
    expect(afterHistorical.status).toBe("suspended");
    const secondSnapshot = await readSnapshot(restored, runId);
    expect(secondSnapshot?.suspendedPaths).toEqual({ [REVIEW_STEP]: [1] });

    const invalidStore = await restoreStore(runId, secondSnapshot as Record<string, unknown>);
    const invalidEngine = createDecisionEngine(invalidStore);
    const invalidRun = await invalidEngine.workflow.createRun({ runId });
    const invalidResult = await invalidRun.resume({
      step: REVIEW_STEP,
      resumeData: { choice: "current_yes", revisionId: "revision-1" },
    });
    expect(invalidResult.status).toBe("failed");

    const restoredAgain = await restoreStore(runId, secondSnapshot as Record<string, unknown>);
    const thirdEngine = createDecisionEngine(restoredAgain);
    const finalRun = await thirdEngine.workflow.createRun({ runId });
    const finalResult = await finalRun.resume({
      step: REVIEW_STEP,
      resumeData: { choice: "current_yes", revisionId: "revision-2" },
    });
    expect(finalResult.status).toBe("success");
    if (finalResult.status === "success") {
      expect(finalResult.result).toEqual({ status: "current_yes", revisionId: "revision-2" });
    }
  });

  it("completes a current answer without asking for a second confirmation", async () => {
    const runId = "unit-current";
    const snapshot = await startSuspended(runId, "revision-1");
    const store = await restoreStore(runId, snapshot);
    const engine = createDecisionEngine(store);
    const run = await engine.workflow.createRun({ runId });
    const result = await run.resume({
      step: REPLY_STEP,
      resumeData: { kind: "current_yes", revisionId: "revision-1" },
    });
    expect(result.status).toBe("success");
    if (result.status === "success") {
      expect(result.result).toEqual({ status: "current_yes", revisionId: "revision-1" });
    }
    const finalSnapshot = await readSnapshot(store, runId);
    expect(finalSnapshot?.status).toBe("success");
    expect(finalSnapshot?.runId).toBe(runId);
  });

  it("does not resume the first step with an answer meant for a different revision", async () => {
    const runId = "unit-wrong-revision";
    const snapshot = await startSuspended(runId, "revision-1");
    const store = await restoreStore(runId, snapshot);
    const engine = createDecisionEngine(store);
    const run = await engine.workflow.createRun({ runId });
    const result = await run.resume({
      step: REPLY_STEP,
      resumeData: { kind: "historical_yes", revisionId: "revision-2" },
    });
    expect(result.status).toBe("failed");
  });

  it("keeps the workflow name and storage version explicit", async () => {
    const runId = "unit-name";
    await startSuspended(runId, "revision-1");
    expect(DECISION_WORKFLOW_ID).toBe("still-open-decision");
    expect(REPLY_STEP).toBe("await-reply");
    expect(REVIEW_STEP).toBe("review-change");
  });
});
