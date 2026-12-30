import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function profileDir(label: string) {
  return mkdtempSync(join(tmpdir(), `still-open-${label}-`));
}

async function openProfile(dir: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(dir, {
    baseURL: process.env.BASE_URL,
    headless: true,
  });
}

async function startShared(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Start with someone" }).click();
  await expect(page.getByRole("heading", { name: "What needs covering?" })).toBeVisible();
  const locator = new URL(page.url()).pathname.split("/").filter(Boolean).pop();
  if (!locator) throw new Error("Shared room did not produce a locator.");
  return locator;
}

test("a shared seat returns in the same profile and cannot be claimed twice", async () => {
  const ownerDir = profileDir("owner");
  const volunteerDir = profileDir("volunteer");
  const otherDir = profileDir("other");
  let owner = await openProfile(ownerDir);
  let volunteer = await openProfile(volunteerDir);
  const other = await openProfile(otherDir);
  try {
    const ownerPage = owner.pages()[0] ?? (await owner.newPage());
    const locator = await startShared(ownerPage);
    await ownerPage.getByRole("button", { name: "Create volunteer invitation" }).click();
    const inviteLink = await ownerPage.getByLabel("Private invitation link").inputValue();
    expect(inviteLink).toContain(`/r/${locator}#invite=`);

    const volunteerPage = volunteer.pages()[0] ?? (await volunteer.newPage());
    await volunteerPage.goto(inviteLink);
    await expect(volunteerPage.getByRole("heading", { name: "Join as the volunteer." })).toBeVisible();
    await volunteerPage.getByRole("button", { name: "Join as the volunteer" }).click();
    await expect(volunteerPage.getByRole("heading", { name: "What can you cover?" })).toBeVisible();
    await expect(volunteerPage.getByText("The organizer has not added a shift yet.")).toBeVisible();

    // The same invitation in a third profile cannot take the occupied seat.
    const otherPage = other.pages()[0] ?? (await other.newPage());
    await otherPage.goto(inviteLink);
    await otherPage.getByRole("button", { name: "Join as the volunteer" }).click();
    await expect(otherPage.getByRole("alert").filter({ hasText: "already been claimed" })).toBeVisible();

    // Close both original browsers, reopen the same profiles and return to their seats.
    await owner.close();
    await volunteer.close();
    owner = await openProfile(ownerDir);
    volunteer = await openProfile(volunteerDir);
    const returningOwner = owner.pages()[0] ?? (await owner.newPage());
    const returningVolunteer = volunteer.pages()[0] ?? (await volunteer.newPage());
    await returningOwner.goto(`/r/${locator}`);
    await expect(returningOwner.getByRole("heading", { name: "What needs covering?" })).toBeVisible();
    await expect(returningOwner.getByText("The volunteer has joined")).toBeVisible();
    await returningVolunteer.goto(`/r/${locator}`);
    await expect(returningVolunteer.getByRole("heading", { name: "What can you cover?" })).toBeVisible();

    // A fresh browser without a cookie sees a neutral explanation, not a private room.
    const fresh = await chromium.launch({ headless: true });
    const freshContext = await fresh.newContext({ baseURL: process.env.BASE_URL });
    const freshPage = await freshContext.newPage();
    await freshPage.goto(`/r/${locator}`);
    await expect(freshPage.getByRole("heading", { name: "We can’t open this roster here." })).toBeVisible();
    await expect(freshPage.getByRole("alert")).toContainText("browser");
    await fresh.close();

    // Root, assets and unknown API routes stay distinct.
    const health = await returningOwner.request.get("/api/health");
    expect(health.status()).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, service: "still-open" });
    const unknown = await returningOwner.request.get("/api/not-a-route");
    expect(unknown.status()).toBeGreaterThanOrEqual(400);
    expect((await unknown.headers())["content-type"] ?? "").not.toContain("text/html");
    const asset = await returningOwner.request.get("/");
    expect(asset.status()).toBe(200);
    expect(await asset.text()).toContain('<div id="root"></div>');
  } finally {
    await owner.close().catch(() => undefined);
    await volunteer.close().catch(() => undefined);
    await other.close().catch(() => undefined);
    for (const dir of [ownerDir, volunteerDir, otherDir]) rmSync(dir, { recursive: true, force: true });
  }
});
