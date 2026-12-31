import { expect, test } from "@playwright/test";

test("a saved draft stays on the device, never appears to the organizer, and does not follow a changed revision", async ({ page }) => {
  const sentinel = "DRAFT-ONLY-7f3-never-share";
  const requests: string[] = [];
  page.on("request", (request) => {
    const body = request.postData();
    if (body) requests.push(body);
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Try both roles" }).click();
  await expect(page.getByRole("heading", { name: "Try the change from both sides." })).toBeVisible();
  const form = page.locator("form.new-shift").first();
  await form.getByLabel("Short shift name").fill("Doors");
  await form.getByLabel("Question to the volunteer").fill("Can you cover Friday evening?");
  await form.getByRole("button", { name: "Share this question" }).click();
  const item = page.locator("article.shift-row").first();
  await expect(item.locator("p.question")).toHaveText("Can you cover Friday evening?");

  await page.getByRole("button", { name: "Act as volunteer" }).click();
  await item.getByLabel(/Add a note or correction/).fill(sentinel);
  await item.getByLabel("Keep this draft on this device").check();
  await expect(item.getByText("Kept on this device only. The organizer cannot see it.")).toBeVisible();

  const stored = await page.evaluate(() => Object.keys(window.localStorage).map((key) => window.localStorage.getItem(key) ?? ""));
  expect(stored.some((value) => value.includes(sentinel))).toBe(true);
  expect(requests.some((body) => body.includes(sentinel))).toBe(false);
  const serverView = await page.evaluate(async () => {
    const locator = window.location.pathname.split("/").filter(Boolean).pop();
    const response = await fetch("/api/rooms/view", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "x-still-open-client": "web" },
      body: JSON.stringify({ locator }),
    });
    return await response.text();
  });
  expect(serverView).not.toContain(sentinel);

  await page.getByRole("button", { name: "Act as organizer" }).click();
  await expect(page.getByText(sentinel)).toHaveCount(0);
  await page.getByRole("button", { name: "Act as volunteer" }).click();
  await expect(item.getByLabel(/Add a note or correction/)).toHaveValue(sentinel);

  // Reload in the same browser: the draft is still there before sending.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Try the change from both sides." })).toBeVisible();
  await page.getByRole("button", { name: "Act as volunteer" }).click();
  const reloadedItem = page.locator("article.shift-row").first();
  await expect(reloadedItem.getByLabel(/Add a note or correction/)).toHaveValue(sentinel);
  expect(requests.some((body) => body.includes(sentinel))).toBe(false);

  // Unchecking removes it from the device.
  await reloadedItem.getByLabel("Keep this draft on this device").uncheck();
  await expect(reloadedItem.getByText("Draft removed from this device.")).toBeVisible();
  const afterClear = await page.evaluate(() => Object.keys(window.localStorage).map((key) => window.localStorage.getItem(key) ?? ""));
  expect(afterClear.some((value) => value.includes(sentinel))).toBe(false);

  // Put a draft on request 1, then change the wording. Request 2 gets an empty draft field.
  await reloadedItem.getByLabel(/Add a note or correction/).fill(sentinel);
  await reloadedItem.getByLabel("Keep this draft on this device").check();
  await page.getByRole("button", { name: "Act as organizer" }).click();
  const organizerItem = page.locator("article.shift-row").first();
  await organizerItem.getByRole("button", { name: "Change this shift" }).click();
  await organizerItem.getByLabel("Question to the volunteer").fill("Can you cover Saturday evening?");
  await organizerItem.getByRole("button", { name: "Share changed question" }).click();
  await expect(organizerItem.locator("p.question")).toHaveText("Can you cover Saturday evening?");
  await page.getByRole("button", { name: "Act as volunteer" }).click();
  const changedItem = page.locator("article.shift-row").first();
  await expect(changedItem.locator("p.question")).toHaveText("Can you cover Saturday evening?");
  await expect(changedItem.getByRole("heading", { name: "This question changed before you answered." })).toBeVisible();
  await expect(changedItem.getByText("Your earlier draft stayed on this device with request 1. It was not sent.")).toBeVisible();
  await changedItem.getByRole("button", { name: "I’ve read request 2 — continue" }).click();
  await expect(changedItem.getByLabel(/Add a note or correction/)).toHaveValue("");
  expect(requests.some((body) => body.includes(sentinel))).toBe(false);
});
