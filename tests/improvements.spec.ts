import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function dir(label: string) {
  return mkdtempSync(join(tmpdir(), `still-open-improve-${label}-`));
}

async function open(dirPath: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(dirPath, { baseURL: process.env.BASE_URL, headless: true });
}

async function pageOf(context: BrowserContext): Promise<Page> {
  return context.pages()[0] ?? (await context.newPage());
}

async function addShift(page: Page, label: string, question: string) {
  const form = page.locator("form.new-shift").first();
  await form.getByLabel("Short shift name").fill(label);
  await form.getByLabel("Question to the volunteer").fill(question);
  await form.getByRole("button", { name: "Share this question" }).click();
  await expect(page.getByRole("heading", { name: label, level: 3 })).toBeVisible();
}

async function startPair(label: string) {
  const ownerDir = dir(`${label}-owner`);
  const volunteerDir = dir(`${label}-volunteer`);
  const owner = await open(ownerDir);
  const volunteer = await open(volunteerDir);
  const ownerPage = await pageOf(owner);
  const volunteerPage = await pageOf(volunteer);
  await ownerPage.goto("/");
  await ownerPage.getByRole("button", { name: "Start with someone" }).click();
  await expect(ownerPage.getByRole("heading", { name: "What needs covering?" })).toBeVisible();
  const locator = new URL(ownerPage.url()).pathname.split("/").filter(Boolean).pop();
  if (!locator) throw new Error("No shared locator");
  await ownerPage.getByRole("button", { name: "Create volunteer invitation" }).click();
  const inviteLink = await ownerPage.getByLabel("Private invitation link").inputValue();
  await volunteerPage.goto(inviteLink);
  await volunteerPage.getByRole("button", { name: "Join as the volunteer" }).click();
  await expect(volunteerPage.getByRole("heading", { name: "What can you cover?" })).toBeVisible();
  return { owner, volunteer, ownerPage, volunteerPage, locator, dirs: [ownerDir, volunteerDir] };
}

function itemNamed(page: Page, label: string) {
  return page.locator("article.shift-row").filter({ has: page.getByRole("heading", { name: label, level: 3 }) });
}

async function closePair(pair: { owner: BrowserContext; volunteer: BrowserContext; dirs: string[] }) {
  await pair.owner.close().catch(() => undefined);
  await pair.volunteer.close().catch(() => undefined);
  for (const path of pair.dirs) rmSync(path, { recursive: true, force: true });
}

test("P0.1 a changed question disarms old controls until both label and wording are reviewed", async () => {
  test.setTimeout(90_000);
  const pair = await startPair("change");
  try {
    const { ownerPage, volunteerPage } = pair;
    await volunteerPage.setViewportSize({ width: 390, height: 844 });
    await addShift(ownerPage, "Lantern desk", "Can you cover Tuesday 2–3 pm?");
    const vItem = itemNamed(volunteerPage, "Lantern desk");
    await expect(vItem.getByRole("button", { name: "Yes, I can cover this" })).toBeVisible();
    await vItem.getByRole("button", { name: "Yes, I can cover this" }).focus();

    const oItem = itemNamed(ownerPage, "Lantern desk");
    await oItem.getByRole("button", { name: "Change this shift" }).click();
    await oItem.getByLabel("Question to the volunteer").fill("Can you cover Tuesday 2–4 pm?");
    await oItem.getByRole("button", { name: "Share changed question" }).click();
    await expect(oItem.locator("p.question")).toHaveText("Can you cover Tuesday 2–4 pm?");

    await expect(vItem.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
    await expect(vItem.locator(".change-pair")).toContainText("Lantern desk");
    await expect(vItem.locator(".change-pair")).toContainText("Can you cover Tuesday 2–3 pm?");
    await expect(vItem.locator(".change-pair")).toContainText("Can you cover Tuesday 2–4 pm?");
    await expect(vItem.getByRole("button", { name: "Yes, I can cover this" })).toHaveCount(0);
    await volunteerPage.keyboard.press("Enter");
    await expect(oItem.getByRole("button", { name: "Save as covered" })).toHaveCount(0);
    await expect(oItem.getByText("Waiting for the volunteer’s reply.")).toBeVisible();

    await vItem.getByRole("button", { name: "I’ve read request 2 — continue" }).click();
    await vItem.getByRole("button", { name: "Yes, I can cover this" }).click();
    await expect(vItem.getByText("Yes received · not saved")).toBeVisible();
    await oItem.getByRole("button", { name: "Save as covered" }).click();
    await expect(oItem.getByText("Covered", { exact: true })).toBeVisible();

    // Label-only change, then a second edit while the volunteer is still reviewing.
    await oItem.getByRole("button", { name: "Change this shift" }).click();
    await oItem.getByLabel("Shift name").fill("Lanterns");
    await oItem.getByRole("button", { name: "Share changed question" }).click();
    const vRenamed = itemNamed(volunteerPage, "Lanterns");
    await expect(vRenamed.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
    await expect(vRenamed.locator(".change-pair")).toContainText("Lantern desk");
    await expect(vRenamed.locator(".change-pair")).toContainText("Lanterns");
    await expect(vRenamed.getByRole("button", { name: "Yes, I can cover this" })).toHaveCount(0);

    const oRenamed = itemNamed(ownerPage, "Lanterns");
    await oRenamed.getByRole("button", { name: "Change this shift" }).click();
    await oRenamed.getByLabel("Question to the volunteer").fill("Can you cover Tuesday 2–6 pm?");
    await oRenamed.getByRole("button", { name: "Share changed question" }).click();
    await expect(vRenamed.locator("p.question")).toHaveText("Can you cover Tuesday 2–6 pm?");
    await expect(vRenamed.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
    await expect(vRenamed.locator(".change-pair")).toContainText("Lanterns");
    await expect(vRenamed.locator(".change-pair")).toContainText("Can you cover Tuesday 2–6 pm?");
    await expect(vRenamed.getByRole("button", { name: "Yes, I can cover this" })).toHaveCount(0);
    await volunteerPage.setViewportSize({ width: 320, height: 640 });
    expect(await volunteerPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
    await expect(vRenamed.getByRole("button", { name: "I’ve read request 4 — continue" })).toBeVisible();
    await volunteerPage.keyboard.press("Enter");
    await expect(oRenamed.getByRole("button", { name: "Save as covered" })).toHaveCount(0);

    await vRenamed.getByRole("button", { name: "I’ve read request 4 — continue" }).click();
    await vRenamed.getByRole("button", { name: "Yes, I can cover this" }).click();
    await oRenamed.getByRole("button", { name: "Save as covered" }).click();
    await expect(oRenamed.getByText("Covered", { exact: true })).toBeVisible();
  } finally {
    await closePair(pair);
  }
});

test("P0.2 a waiting volunteer can answer and the matching hold releases atomically", async () => {
  test.setTimeout(90_000);
  const pair = await startPair("wait-yes");
  try {
    const { ownerPage, volunteerPage } = pair;
    await addShift(ownerPage, "Door", "Can you cover Tuesday?");
    const vItem = itemNamed(volunteerPage, "Door");
    const oItem = itemNamed(ownerPage, "Door");
    await vItem.getByRole("button", { name: "Please wait while I answer" }).click();
    await expect(vItem.getByText("The room is waiting for you.")).toBeVisible();
    await oItem.getByRole("button", { name: "Change this shift" }).click();
    await expect(oItem.getByRole("button", { name: "Share changed question" })).toBeDisabled();
    await oItem.getByRole("button", { name: "Cancel" }).click();

    await vItem.getByRole("button", { name: "Yes, I can cover this" }).click();
    await expect(vItem.getByText("Yes received · not saved")).toBeVisible();
    await expect(vItem.getByText("The room is waiting for you.")).toHaveCount(0);
    await oItem.getByRole("button", { name: "Save as covered" }).click();
    await expect(oItem.getByText("Covered", { exact: true })).toBeVisible();

    await ownerPage.reload();
    await volunteerPage.reload();
    await expect(itemNamed(ownerPage, "Door").getByText("Covered", { exact: true })).toBeVisible();
    await expect(itemNamed(volunteerPage, "Door").getByText("The organizer saved this assignment.")).toBeVisible();
  } finally {
    await closePair(pair);
  }
});

test("P0.2 wait -> no and wait -> defer keep an explicit release path", async () => {
  test.setTimeout(90_000);
  const pair = await startPair("wait-other");
  try {
    const { ownerPage, volunteerPage } = pair;
    await addShift(ownerPage, "Door", "Can you cover Tuesday?");
    let vItem = itemNamed(volunteerPage, "Door");
    let oItem = itemNamed(ownerPage, "Door");
    await vItem.getByRole("button", { name: "Please wait while I answer" }).click();
    await vItem.getByRole("button", { name: "I can’t cover this" }).click();
    await expect(vItem.getByText("You can’t cover this")).toBeVisible();
    await expect(vItem.getByText("The room is waiting for you.")).toHaveCount(0);
    await oItem.getByRole("button", { name: "Offer a different shift" }).click();
    await oItem.getByLabel("Question to the volunteer").fill("Can you cover Thursday?");
    await oItem.getByRole("button", { name: "Share changed question" }).click();
    await expect(vItem.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
    await vItem.getByRole("button", { name: "I’ve read request 2 — continue" }).click();
    await expect(vItem.getByRole("button", { name: "Yes, I can cover this" })).toBeVisible();

    // A second room for defer while waiting, reload, and explicit release.
    const second = await startPair("wait-defer");
    try {
      const { ownerPage: o2, volunteerPage: v2 } = second;
      await addShift(o2, "Gate", "Can you cover Wednesday?");
      const v2Item = itemNamed(v2, "Gate");
      const o2Item = itemNamed(o2, "Gate");
      await v2Item.getByRole("button", { name: "Please wait while I answer" }).click();
      await v2Item.getByRole("button", { name: "I’ll answer later" }).click();
      await expect(v2Item.getByText("The room is still waiting until you release it.")).toBeVisible();
      await v2.reload();
      await expect(itemNamed(v2, "Gate").getByRole("button", { name: "Let the organizer continue" })).toBeVisible();
      await o2Item.getByRole("button", { name: "Change this shift" }).click();
      await expect(o2Item.getByRole("button", { name: "Share changed question" })).toBeDisabled();
      await itemNamed(v2, "Gate").getByRole("button", { name: "Let the organizer continue" }).click();
      await expect(o2Item.getByRole("button", { name: "Share changed question" })).toBeEnabled();
      await o2Item.getByRole("button", { name: "Cancel" }).click();
    } finally {
      await closePair(second);
    }
  } finally {
    await closePair(pair);
  }
});

test("P0.2 wait -> earlier-only -> review keeps a reachable release control", async () => {
  test.setTimeout(90_000);
  const pair = await startPair("wait-earlier");
  try {
    const { ownerPage, volunteerPage } = pair;
    await addShift(ownerPage, "Door", "Can you cover Tuesday?");
    let vItem = itemNamed(volunteerPage, "Door");
    let oItem = itemNamed(ownerPage, "Door");
    await oItem.getByRole("button", { name: "Change this shift" }).click();
    await oItem.getByLabel("Question to the volunteer").fill("Can you cover Wednesday?");
    await oItem.getByRole("button", { name: "Share changed question" }).click();
    await expect(vItem.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
    await vItem.getByRole("button", { name: "I’ve read request 2 — continue" }).click();
    await vItem.getByRole("button", { name: "Please wait while I answer" }).click();
    await vItem.getByRole("button", { name: "Send my earlier yes for request 1 only" }).click();
    await expect(vItem.getByText("Your earlier reply is saved under its own request.")).toBeVisible();
    await expect(vItem.getByText("The room is waiting for you.")).toBeVisible();
    await oItem.getByRole("button", { name: "Change this shift" }).click();
    await expect(oItem.getByRole("button", { name: "Share changed question" })).toBeDisabled();
    await vItem.getByRole("button", { name: "Let the organizer continue" }).click();
    await expect(vItem.getByText("The room is waiting for you.")).toHaveCount(0);
    await expect(oItem.getByRole("button", { name: "Share changed question" })).toBeEnabled();
    await oItem.getByRole("button", { name: "Cancel" }).click();
    await vItem.getByRole("button", { name: "I can’t cover this" }).click();
    await expect(vItem.getByText("You can’t cover this")).toBeVisible();
  } finally {
    await closePair(pair);
  }
});

test("P1.5 withdrawing before save leaves the row unfilled and re-asks cleanly", async () => {
  test.setTimeout(60_000);
  const dirPath = dir("withdraw-before");
  const context = await open(dirPath);
  try {
    const page = await pageOf(context);
    await page.goto("/");
    await page.getByRole("button", { name: "Try both roles" }).click();
    await addShift(page, "Door", "Can you cover Friday?");
    await page.getByRole("button", { name: "Act as volunteer" }).click();
    await page.getByRole("button", { name: "Yes, I can cover this" }).click();
    await expect(page.getByText("Yes received · not saved")).toBeVisible();
    await page.getByRole("button", { name: "Withdraw my yes" }).click();
    await expect(page.getByText("Withdrawn · unfilled")).toBeVisible();
    await page.getByRole("button", { name: "Act as organizer" }).click();
    await expect(page.getByText("Withdrawn · unfilled")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save as covered" })).toHaveCount(0);
    await page.getByRole("button", { name: "Re-ask this shift" }).click();
    await page.getByRole("button", { name: "Share changed question" }).click();
    await page.getByRole("button", { name: "Act as volunteer" }).click();
    await expect(page.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
  } finally {
    await context.close();
    rmSync(dirPath, { recursive: true, force: true });
  }
});

test("P0.3 a note cannot be silently lost by a yes", async () => {
  test.setTimeout(90_000);
  const pair = await startPair("qualified");
  try {
    const { ownerPage, volunteerPage } = pair;
    await addShift(ownerPage, "Lantern desk", "Can you cover Tuesday 2–3 pm?");
    const vItem = itemNamed(volunteerPage, "Lantern desk");
    const oItem = itemNamed(ownerPage, "Lantern desk");
    const note = vItem.getByLabel(/Add a note or correction/);
    await note.fill("Only if I can leave at 2:30.");
    await vItem.getByRole("button", { name: "Yes, I can cover this" }).click();
    await expect(vItem.getByRole("heading", { name: "Your note has not been sent." })).toBeVisible();
    await expect(vItem.locator(".yes-choice blockquote")).toHaveText("Only if I can leave at 2:30.");
    await expect(oItem.getByRole("button", { name: "Save as covered" })).toHaveCount(0);
    await vItem.getByRole("button", { name: "Cancel" }).click();
    await expect(note).toHaveValue("Only if I can leave at 2:30.");

    await vItem.getByRole("button", { name: "Yes, I can cover this" }).click();
    await vItem.getByRole("button", { name: "Send correction and leave open" }).click();
    await expect(vItem.getByText("Correction sent for request 1.")).toBeVisible();
    await expect(vItem.getByText("Open", { exact: true })).toBeVisible();
    await expect(oItem.getByText("Correction received for request 1.")).toBeVisible();
    await expect(oItem.locator(".answer-receipt").getByText("Only if I can leave at 2:30.")).toBeVisible();
    await expect(oItem.getByRole("button", { name: "Save as covered" })).toHaveCount(0);
    await expect(oItem.locator(".revision.is-current").getByText("Correction · shift left open")).toBeVisible();

    await oItem.getByRole("button", { name: "Offer a different shift" }).click();
    await oItem.getByLabel("Question to the volunteer").fill("Can you cover Tuesday 2–4 pm?");
    await oItem.getByRole("button", { name: "Share changed question" }).click();
    await expect(vItem.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
    await vItem.getByRole("button", { name: "I’ve read request 2 — continue" }).click();
    await note.fill("Only if Sam can help.");
    await vItem.getByRole("button", { name: "Yes, I can cover this" }).click();
    await vItem.getByRole("button", { name: "Set note aside and say Yes to the whole shift" }).click();
    await expect(vItem.getByText("Yes received · not saved")).toBeVisible();
    await oItem.getByRole("button", { name: "Save as covered" }).click();
    await expect(oItem.getByText("Covered", { exact: true })).toBeVisible();
  } finally {
    await closePair(pair);
  }
});

test("P1.5 withdrawal is visible, prior save is past, and a re-ask needs a fresh yes", async () => {
  test.setTimeout(90_000);
  const pair = await startPair("withdraw");
  try {
    const { ownerPage, volunteerPage, locator } = pair;
    await addShift(ownerPage, "Door", "Can you cover Friday?");
    const vItem = itemNamed(volunteerPage, "Door");
    const oItem = itemNamed(ownerPage, "Door");
    await vItem.getByRole("button", { name: "Yes, I can cover this" }).click();
    await oItem.getByRole("button", { name: "Save as covered" }).click();
    await expect(oItem.getByText("Covered", { exact: true })).toBeVisible();
    const beforeWithdraw = await volunteerPage.evaluate(async (loc) => {
      const response = await fetch("/api/rooms/view", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-still-open-client": "web" },
        body: JSON.stringify({ locator: loc }),
      });
      return await response.json();
    }, locator);
    const oldResponseId = beforeWithdraw.view.items[0].currentResponse.id;

    await vItem.getByRole("button", { name: "Withdraw my yes" }).click();
    await expect(vItem.getByText("Withdrawn · unfilled")).toBeVisible();
    await expect(oItem.getByText("Withdrawn · unfilled")).toBeVisible();
    await expect(vItem.locator(".withdrawal-record")).toContainText("Withdrawn by the volunteer");
    await expect(vItem.locator(".placement-record.is-past")).toContainText("later withdrawn");
    await expect(oItem.getByRole("button", { name: "Re-ask this shift" })).toBeVisible();

    const staleSave = await ownerPage.evaluate(
      async ({ loc, responseId }) => {
        const response = await fetch("/api/commands", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", "x-still-open-client": "web" },
          body: JSON.stringify({
            locator: loc,
            requestId: crypto.randomUUID(),
            type: "save",
            role: "organizer",
            itemId: (await (await fetch("/api/rooms/view", {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json", "x-still-open-client": "web" },
              body: JSON.stringify({ locator: loc }),
            })).json()).view.items[0].id,
            revisionId: (await (await fetch("/api/rooms/view", {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json", "x-still-open-client": "web" },
              body: JSON.stringify({ locator: loc }),
            })).json()).view.items[0].currentRevisionId,
            responseId,
          }),
        });
        return await response.json();
      },
      { loc: locator, responseId: oldResponseId },
    );
    expect(staleSave.ok).toBe(false);

    await oItem.getByRole("button", { name: "Re-ask this shift" }).click();
    await oItem.getByRole("button", { name: "Share changed question" }).click();
    await expect(vItem.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
    await vItem.getByRole("button", { name: "I’ve read request 2 — continue" }).click();
    await vItem.getByRole("button", { name: "Yes, I can cover this" }).click();
    await oItem.getByRole("button", { name: "Save as covered" }).click();
    await expect(oItem.getByText("Covered", { exact: true })).toBeVisible();
  } finally {
    await closePair(pair);
  }
});

test("P1.6 erase clears the other connected seat and its retained drafts", async () => {
  test.setTimeout(90_000);
  const pair = await startPair("erase-peer");
  try {
    const { ownerPage, volunteerPage } = pair;
    const sentinel = "PEER-DRAFT-CLEAR-6a1";
    await addShift(ownerPage, "Door", "Can you cover Friday?");
    const vItem = itemNamed(volunteerPage, "Door");
    await vItem.getByLabel(/Add a note or correction/).fill(sentinel);
    await vItem.getByLabel("Keep this draft on this device").check();
    const hasDraft = await volunteerPage.evaluate((value) =>
      Object.keys(window.localStorage).some((key) => (window.localStorage.getItem(key) ?? "").includes(value)),
      sentinel,
    );
    expect(hasDraft).toBe(true);

    await ownerPage.getByRole("button", { name: "End and erase this exercise" }).click();
    await ownerPage.getByRole("button", { name: "End and erase this exercise" }).last().click();
    await expect(ownerPage.getByRole("heading", { name: "An answer belongs to the question it was given for." })).toBeVisible();

    await expect(volunteerPage.getByRole("heading", { name: "We can’t open this roster here." })).toBeVisible();
    const draftsAfter = await volunteerPage.evaluate((value) =>
      Object.keys(window.localStorage).some((key) => (window.localStorage.getItem(key) ?? "").includes(value)),
      sentinel,
    );
    expect(draftsAfter).toBe(false);
    await expect(volunteerPage.getByText("The organizer has not added a shift yet.")).toHaveCount(0);
  } finally {
    await closePair(pair);
  }
});

test("P1.5 the eight-version limit has a clear explanation and exit", async () => {
  test.setTimeout(60_000);
  const dirPath = dir("version-limit");
  const context = await open(dirPath);
  try {
    const page = await pageOf(context);
    await page.goto("/");
    await page.getByRole("button", { name: "Try both roles" }).click();
    await addShift(page, "Door", "Question 1?");
    const item = page.locator("article.shift-row").first();
    for (let version = 2; version <= 8; version += 1) {
      await item.getByRole("button", { name: "Change this shift" }).click();
      await item.getByLabel("Question to the volunteer").fill(`Question ${version}?`);
      await item.getByRole("button", { name: "Share changed question" }).click();
      await expect(item.locator("p.question")).toHaveText(`Question ${version}?`);
    }
    await expect(item.getByText("This shift has reached its limit of eight versions.")).toBeVisible();
    await expect(item.getByRole("button", { name: "Change this shift" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "End and erase this exercise" })).toBeVisible();
  } finally {
    await context.close();
    rmSync(dirPath, { recursive: true, force: true });
  }
});

test("P2.7 home offers a same-browser return without exposing shift details", async () => {
  test.setTimeout(60_000);
  const dirPath = dir("return");
  const context = await open(dirPath);
  try {
    const page = await pageOf(context);
    await page.goto("/");
    await page.getByRole("button", { name: "Try both roles" }).click();
    await expect(page.getByRole("heading", { name: "Try the change from both sides." })).toBeVisible();
    const form = page.locator("form.new-shift").first();
    await form.getByLabel("Short shift name").fill("Door");
    await form.getByLabel("Question to the volunteer").fill("Can you cover Friday?");
    await form.getByRole("button", { name: "Share this question" }).click();
    await page.getByRole("button", { name: "Act as volunteer" }).click();
    await page.getByRole("button", { name: "I’ll answer later" }).click();
    await page.getByRole("link", { name: "Back to Still Open" }).click();
    await expect(page.getByRole("heading", { name: "An answer belongs to the question it was given for." })).toBeVisible();
    const continueLink = page.getByRole("link", { name: "Continue your exercise" });
    await expect(continueLink).toBeVisible();
    await expect(page.getByText("Can you cover Friday?")).toHaveCount(0);
    await continueLink.click();
    await expect(page.getByRole("heading", { name: "Try the change from both sides." })).toBeVisible();
    await page.getByRole("button", { name: "Act as volunteer" }).click();
    await expect(page.getByText("You chose to answer later.")).toBeVisible();

    const otherDir = dir("return-other");
    const other = await open(otherDir);
    try {
      const otherPage = await pageOf(other);
      await otherPage.goto("/");
      await expect(otherPage.getByRole("link", { name: "Continue your exercise" })).toHaveCount(0);
    } finally {
      await other.close();
      rmSync(otherDir, { recursive: true, force: true });
    }
  } finally {
    await context.close();
    rmSync(dirPath, { recursive: true, force: true });
  }
});
