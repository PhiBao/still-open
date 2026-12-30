#!/usr/bin/env node
/**
 * T02 persistence proof. Each phase starts a fresh local Convex dev process,
 * runs a Convex CLI invocation in its own process, then stops the backend.
 * The only data passed between phases is the committed Convex checkpoint.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const convexBin = resolve(root, "node_modules/.bin/convex");
const runDir = process.env.RUN_DIR
  ? resolve(process.env.RUN_DIR)
  : resolve(
      root,
      "../common/discovery/buildbreak-2026-week-3/build/evidence",
      `t02-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`,
    );

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function startBackend() {
  const child = spawn(convexBin, ["dev", "--typecheck", "disable"], {
    cwd: root,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let exited = false;
  let exitCode = null;
  const capture = (chunk) => {
    output = (output + chunk.toString()).slice(-8000);
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.on("exit", (code) => {
    exited = true;
    exitCode = code;
  });
  const deadline = Date.now() + 45_000;
  while (!output.includes("Convex functions ready")) {
    if (exited) throw new Error(`Local Convex exited before ready (code ${exitCode}).`);
    if (Date.now() > deadline) throw new Error("Local Convex did not become ready in 45 seconds.");
    await sleep(150);
  }
  return child;
}

async function stopBackend(child) {
  if (!child || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
  const deadline = Date.now() + 5000;
  while (child.exitCode === null && Date.now() < deadline) await sleep(100);
  if (child.exitCode === null) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

function runConvex(functionName, args) {
  const result = spawnSync(convexBin, ["run", functionName, JSON.stringify(args)], {
    cwd: root,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (result.status !== 0) {
    const message = `${result.stderr || result.stdout || "no output"}`.slice(-1000);
    throw new Error(`convex run ${functionName} failed: ${message}`);
  }
  try {
    return JSON.parse(result.stdout.trim());
  } catch {
    throw new Error(`convex run ${functionName} did not return JSON.`);
  }
}

function runConvexAsync(functionName, args) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(convexBin, ["run", functionName, JSON.stringify(args)], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let errorOutput = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      errorOutput += chunk;
    });
    child.on("error", rejectRun);
    child.on("close", (code) => {
      if (code !== 0) {
        rejectRun(new Error(`convex run ${functionName} failed: ${(errorOutput || output).slice(-800)}`));
        return;
      }
      try {
        resolveRun(JSON.parse(output.trim()));
      } catch {
        rejectRun(new Error(`convex run ${functionName} did not return JSON.`));
      }
    });
  });
}

async function withBackend(callback) {
  const backend = await startBackend();
  try {
    return await callback();
  } finally {
    await stopBackend(backend);
  }
}

function rawCheckpoint(itemKey) {
  return runConvex("checkpoints:load", { itemKey });
}

const runId = `t02-${randomUUID()}`;
const itemKey = `t02-${randomUUID()}`;
const observations = { startedAt: new Date().toISOString(), runId, phases: {}, checks: {} };
let backend;

try {
  // 1. Start and suspend, then stop the entire local backend.
  backend = await startBackend();
  try {
    observations.phases.start = runConvex("workflow:proofStart", {
      itemKey,
      runId,
      revisionId: "revision-2",
      earlierRevisionIds: ["revision-1"],
    });
  } finally {
    await stopBackend(backend);
  }
  observations.checks.suspendedOnStart =
    observations.phases.start.ok === true &&
    observations.phases.start.status === "suspended" &&
    observations.phases.start.step === "await-reply" &&
    observations.phases.start.version === 1;

  // 2. Wrong step, missing checkpoint and an uncommitted resume are separate processes.
  observations.phases.wrongStep = await withBackend(async () =>
    runConvex("workflow:proofReview", {
      itemKey,
      runId,
      revisionId: "revision-2",
      expectedVersion: 1,
    }),
  );
  observations.phases.missing = await withBackend(async () =>
    runConvex("workflow:proofReply", {
      itemKey: `missing-${randomUUID()}`,
      runId,
      revisionId: "revision-1",
      expectedVersion: 1,
    }),
  );
  observations.phases.uncommitted = await withBackend(async () =>
    runConvex("workflow:proofReply", {
      itemKey,
      runId,
      revisionId: "revision-1",
      expectedVersion: 1,
      commit: false,
    }),
  );
  observations.phases.afterUncommitted = await withBackend(async () => {
    const raw = rawCheckpoint(itemKey);
    return { version: raw.version, status: raw.status, step: raw.step, runId: raw.runId };
  });

  // 3. Commit the historical reply from the unchanged checkpoint in another process.
  observations.phases.reply = await withBackend(async () =>
    runConvex("workflow:proofReply", {
      itemKey,
      runId,
      revisionId: "revision-1",
      expectedVersion: 1,
    }),
  );
  observations.phases.afterReply = await withBackend(async () => {
    const raw = rawCheckpoint(itemKey);
    return {
      version: raw.version,
      status: raw.status,
      step: raw.step,
      runId: raw.runId,
      suspendedPaths: raw.snapshot?.suspendedPaths,
      result: raw.snapshot?.result,
    };
  });

  // 4. Two competing review actions read the same checkpoint and try to commit.
  observations.phases.race = await withBackend(async () => {
    const first = runConvexAsync("workflow:proofReview", {
      itemKey,
      runId,
      revisionId: "revision-2",
      expectedVersion: 2,
      choice: "current_yes",
    });
    const second = runConvexAsync("workflow:proofReview", {
      itemKey,
      runId,
      revisionId: "revision-2",
      expectedVersion: 2,
      choice: "decline",
    });
    const settled = await Promise.allSettled([first, second]);
    return settled.map((entry) =>
      entry.status === "fulfilled" ? entry.value : { error: String(entry.reason).slice(0, 500) },
    );
  });
  observations.phases.final = await withBackend(async () => {
    const raw = rawCheckpoint(itemKey);
    return {
      version: raw.version,
      status: raw.status,
      step: raw.step,
      runId: raw.runId,
      suspendedPaths: raw.snapshot?.suspendedPaths,
      result: raw.snapshot?.result,
    };
  });

  const raceCommitted = observations.phases.race.filter((r) => r?.ok === true && r?.committed === true);
  const raceRejected = observations.phases.race.filter((r) => r?.ok === false);
  const result = observations.phases.final.result;
  observations.checks.wrongStepRejected = observations.phases.wrongStep.ok === false && observations.phases.wrongStep.reason === "wrong-step";
  observations.checks.missingRejected = observations.phases.missing.ok === false && observations.phases.missing.reason === "missing";
  observations.checks.uncommittedNotVisible =
    observations.phases.uncommitted.ok === true &&
    observations.phases.uncommitted.committed === false &&
    observations.phases.uncommitted.status === "suspended" &&
    observations.phases.uncommitted.step === "review-change" &&
    observations.phases.afterUncommitted.version === 1 &&
    observations.phases.afterUncommitted.step === "await-reply";
  observations.checks.replyCommitted =
    observations.phases.reply.ok === true &&
    observations.phases.reply.committed === true &&
    observations.phases.reply.version === 2 &&
    observations.phases.reply.step === "review-change" &&
    observations.phases.afterReply.version === 2 &&
    observations.phases.afterReply.step === "review-change";
  observations.checks.oneRaceWinner =
    raceCommitted.length === 1 &&
    raceRejected.length === 1 &&
    observations.phases.final.version === 3 &&
    observations.phases.final.status === "success" &&
    result?.revisionId === "revision-2" &&
    (result?.status === "current_yes" || result?.status === "decline") &&
    result?.status === raceCommitted[0]?.choice;
  observations.checks.freshProcesses =
    new Set([
      observations.phases.start.pid,
      observations.phases.uncommitted.pid,
      observations.phases.reply.pid,
      ...raceCommitted.map((r) => r.pid),
    ].filter(Boolean)).size >= 3;
  observations.checks.boundedSnapshots = [
    observations.phases.start.snapshotBytes,
    observations.phases.uncommitted.snapshotBytes,
    observations.phases.reply.snapshotBytes,
    ...raceCommitted.map((r) => r.snapshotBytes),
  ].every((bytes) => typeof bytes === "number" && bytes > 0 && bytes < 64 * 1024);

  const allPass = Object.values(observations.checks).every(Boolean);
  observations.passed = allPass;
  observations.finishedAt = new Date().toISOString();
  mkdirSync(runDir, { recursive: true });
  writeFileSync(resolve(runDir, "checkpoint.json"), JSON.stringify(observations, null, 2) + "\n");
  const lines = [
    "# T02 · Mastra checkpoint proof",
    "",
    `- Run: ${runId}`,
    `- Started: ${observations.startedAt}`,
    `- Finished: ${observations.finishedAt}`,
    `- Mode: local Convex backend; each phase used a fresh \`convex dev\` process and a separate \`convex run\` process`,
    `- Result: ${allPass ? "PASS" : "FAIL"}`,
    "",
    "| Check | Observed |",
    "|---|---|",
    ...Object.entries(observations.checks).map(([name, value]) => `| ${name} | ${value ? "yes" : "NO"} |`),
    "",
    "## Observed transitions",
    "",
    "```json",
    JSON.stringify(
      {
        start: observations.phases.start,
        uncommitted: observations.phases.uncommitted,
        afterUncommitted: observations.phases.afterUncommitted,
        reply: observations.phases.reply,
        afterReply: observations.phases.afterReply,
        race: observations.phases.race,
        final: observations.phases.final,
      },
      null,
      2,
    ),
    "```",
    "",
    "Raw snapshots stay in the private Convex backend and are not included here. No secrets or external requests were involved.",
    "",
  ];
  writeFileSync(resolve(runDir, "checkpoint.md"), lines.join("\n"));
  console.log(JSON.stringify({ passed: allPass, checks: observations.checks, runDir }, null, 2));
  if (!allPass) process.exitCode = 1;
} finally {
  await stopBackend(backend);
}
