import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function profileDir(label: string) {
  return mkdtempSync(join(tmpdir(), `still-open-journey-${label}-`));
}

async function openProfile(dir: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(dir, { baseURL: process.env.BASE_URL, headless: true });
}

async function pageOf(context: BrowserContext): Promise<Page> {
  return context.pages()[0] ?? (await context.newPage());
}

async function startShared(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Start with someone" }).click();
  await expect(page.getByRole("heading", { name: "What needs covering?" })).toBeVisible();
  const locator = new URL(page.url()).pathname.split("/").filter(Boolean).pop();
  if (!locator) throw new Error("Shared room did not produce a locator.");
  return locator;
}

async function addShift(page: Page, label: string, question: string) {
  const forms = page.locator("form.new-shift");
  const form = forms.first();
  await form.getByLabel("Short shift name").fill(label);
  await form.getByLabel("Question to the volunteer").fill(question);
  await form.getByRole("button", { name: "Share this question" }).click();
  await expect(page.getByRole("heading", { name: label, level: 3 })).toBeVisible();
}

test("the changed shift needs a fresh answer, while an untouched shift can still be covered", async () => {
  const ownerDir = profileDir("owner");
  const volunteerDir = profileDir("volunteer");
  let owner = await openProfile(ownerDir);
  let volunteer = await openProfile(volunteerDir);
  try {
    let ownerPage = await pageOf(owner);
    const locator = await startShared(ownerPage);
    await ownerPage.getByRole("button", { name: "Create volunteer invitation" }).click();
    const inviteLink = await ownerPage.getByLabel("Private invitation link").inputValue();

    let volunteerPage = await pageOf(volunteer);
    await volunteerPage.goto(inviteLink);
    await volunteerPage.getByRole("button", { name: "Join as the volunteer" }).click();
    await expect(volunteerPage.getByRole("heading", { name: "What can you cover?" })).toBeVisible();

    await addShift(ownerPage, "Doors", "Can you cover Friday evening?");
    await addShift(ownerPage, "Chairs", "Can you set up chairs on Monday?");
    await expect(volunteerPage.getByRole("heading", { name: "Doors", level: 3 })).toBeVisible();
    await expect(volunteerPage.getByRole("heading", { name: "Chairs", level: 3 })).toBeVisible();

    // The volunteer defers one question and answers the untouched question.
    const doors = volunteerPage.locator("article.shift-row").filter({ has: volunteerPage.getByRole("heading", { name: "Doors", level: 3 }) });
    await doors.getByRole("button", { name: "I’ll answer later" }).click();
    await expect(doors.getByText("You chose to answer later.")).toBeVisible();
    const chairs = volunteerPage.locator("article.shift-row").filter({ has: volunteerPage.getByRole("heading", { name: "Chairs", level: 3 }) });
    await chairs.getByRole("button", { name: "Yes, I can cover this" }).click();
    await expect(chairs.getByText("Yes received · not saved")).toBeVisible();
    const chairsOwner = ownerPage.locator("article.shift-row").filter({ has: ownerPage.getByRole("heading", { name: "Chairs", level: 3 }) });
    await chairsOwner.getByRole("button", { name: "Save as covered" }).click();
    await expect(chairsOwner.getByText("Covered", { exact: true })).toBeVisible();

    // Both people leave while Doors is still open.
    await owner.close();
    await volunteer.close();
    owner = await openProfile(ownerDir);
    volunteer = await openProfile(volunteerDir);
    ownerPage = await pageOf(owner);
    volunteerPage = await pageOf(volunteer);
    await ownerPage.goto(`/r/${locator}`);
    await volunteerPage.goto(`/r/${locator}`);
    await expect(ownerPage.getByRole("heading", { name: "What needs covering?" })).toBeVisible();
    await expect(volunteerPage.getByRole("heading", { name: "What can you cover?" })).toBeVisible();
    const chairsReturning = volunteerPage.locator("article.shift-row").filter({ has: volunteerPage.getByRole("heading", { name: "Chairs", level: 3 }) });

    // Only Doors changes. Chairs stays covered.
    const doorsOwner = ownerPage.locator("article.shift-row").filter({ has: ownerPage.getByRole("heading", { name: "Doors", level: 3 }) });
    await doorsOwner.getByRole("button", { name: "Change this shift" }).click();
    await doorsOwner.getByLabel("Question to the volunteer").fill("Can you cover Saturday evening?");
    await doorsOwner.getByRole("button", { name: "Share changed question" }).click();
    await expect(doorsOwner.locator("p.question")).toHaveText("Can you cover Saturday evening?");
    await expect(doorsOwner.getByText("Waiting for the volunteer’s reply.")).toBeVisible();

    const doorsVolunteer = volunteerPage.locator("article.shift-row").filter({ has: volunteerPage.getByRole("heading", { name: "Doors", level: 3 }) });
    await expect(doorsVolunteer.locator("p.question")).toHaveText("Can you cover Saturday evening?");
    await expect(chairsReturning.getByText("Saved", { exact: true })).toBeVisible();
    // The change disarms answering until the volunteer deliberately reviews both versions.
    await expect(doorsVolunteer.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
    await expect(doorsVolunteer.locator(".change-pair")).toContainText("Doors");
    await expect(doorsVolunteer.locator(".change-pair")).toContainText("Can you cover Friday evening?");
    await expect(doorsVolunteer.locator(".change-pair")).toContainText("Can you cover Saturday evening?");
    await expect(doorsVolunteer.getByRole("button", { name: "Yes, I can cover this" })).toHaveCount(0);
    // The previous request is visible with its original wording and no borrowed answer.
    await expect(doorsVolunteer.locator(".revision.is-earlier").getByText("Can you cover Friday evening?")).toBeVisible();
    await expect(doorsVolunteer.locator(".revision.is-earlier").getByText("No reply recorded for this wording.")).toBeVisible();
    await expect(doorsVolunteer.locator(".revision.is-current").getByText("No reply recorded for this wording.")).toBeVisible();
    await doorsVolunteer.getByRole("button", { name: "I’ve read request 2 — continue" }).click();
    await expect(doorsVolunteer.getByRole("button", { name: "Yes, I can cover this" })).toBeVisible();

    // The volunteer can still say what they meant for the earlier request, without filling Saturday.
    await doorsVolunteer.getByRole("button", { name: "Send my earlier yes for request 1 only" }).click();
    await expect(doorsVolunteer.getByText("Your earlier reply is saved under its own request.")).toBeVisible();
    await expect(doorsVolunteer.getByText("Earlier yes")).toBeVisible();
    await expect(doorsVolunteer.getByText("Open", { exact: true })).toBeVisible();

    // The organizer cannot save the earlier answer as coverage for the current wording.
    await expect(doorsOwner.getByRole("button", { name: "Save as covered" })).toHaveCount(0);
    await expect(doorsOwner.getByText("The volunteer is reviewing the changed wording.")).toBeVisible();
    await expect(doorsOwner.getByText("Earlier yes")).toBeVisible();

    // The volunteer reviews Saturday, declines, and gives a correction.
    await doorsVolunteer.getByLabel(/Add a note or correction/).fill("Saturday doesn’t work. Could we do Sunday?");
    await doorsVolunteer.getByRole("button", { name: "I can’t cover this" }).click();
    await expect(doorsVolunteer.getByText("You can’t cover this")).toBeVisible();
    await expect(doorsOwner.getByText("Can’t cover request 2.")).toBeVisible();
    await expect(doorsOwner.locator(".answer-receipt").getByText("Saturday doesn’t work. Could we do Sunday?")).toBeVisible();

    // The organizer acts on the correction and offers a different wording.
    await doorsOwner.getByRole("button", { name: "Offer a different shift" }).click();
    await doorsOwner.getByLabel("Question to the volunteer").fill("Can you cover Sunday afternoon?");
    await doorsOwner.getByRole("button", { name: "Share changed question" }).click();
    await expect(doorsOwner.locator("p.question")).toHaveText("Can you cover Sunday afternoon?");
    await expect(doorsVolunteer.locator("p.question")).toHaveText("Can you cover Sunday afternoon?");
    await expect(chairsReturning.getByText("Saved", { exact: true })).toBeVisible();
    await expect(doorsVolunteer.getByRole("button", { name: "Yes, I can cover this" })).toHaveCount(0);
    await doorsVolunteer.getByRole("button", { name: "I’ve read request 3 — continue" }).click();

    // Fresh yes on request 3 is the only thing that can be saved.
    await doorsVolunteer.getByRole("button", { name: "Yes, I can cover this" }).click();
    await expect(doorsVolunteer.getByText("Yes received · not saved")).toBeVisible();
    await doorsOwner.getByRole("button", { name: "Save as covered" }).click();
    await expect(doorsOwner.getByText("Covered", { exact: true })).toBeVisible();
    await expect(doorsVolunteer.getByText("The organizer saved this assignment.")).toBeVisible();
    await expect(doorsVolunteer.getByText("Yes received · not saved")).toHaveCount(0);

    // Return once more and independently check the saved request number and wording.
    await volunteer.close();
    volunteer = await openProfile(volunteerDir);
    volunteerPage = await pageOf(volunteer);
    await volunteerPage.goto(`/r/${locator}`);
    const returningDoors = volunteerPage.locator("article.shift-row").filter({ has: volunteerPage.getByRole("heading", { name: "Doors", level: 3 }) });
    await expect(returningDoors.getByText("Saved", { exact: true })).toBeVisible();
    await expect(returningDoors.locator("p.question")).toHaveText("Can you cover Sunday afternoon?");
    await expect(returningDoors.getByText("You said yes to request 3.")).toBeVisible();
    await expect(returningDoors.getByText("The organizer saved this assignment.")).toBeVisible();
  } finally {
    await owner.close().catch(() => undefined);
    await volunteer.close().catch(() => undefined);
    for (const dir of [ownerDir, volunteerDir]) rmSync(dir, { recursive: true, force: true });
  }
});
