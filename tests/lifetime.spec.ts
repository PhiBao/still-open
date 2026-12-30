import { expect, test } from "@playwright/test";

test("ending an exercise erases the room for its return path", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try both roles" }).click();
  await expect(page.getByRole("heading", { name: "Try the change from both sides." })).toBeVisible();
  const locator = new URL(page.url()).pathname.split("/").filter(Boolean).pop();
  if (!locator) throw new Error("Practice room did not produce a locator.");
  const form = page.locator("form.new-shift").first();
  await form.getByLabel("Short shift name").fill("Doors");
  await form.getByLabel("Question to the volunteer").fill("Can you cover Friday evening?");
  await form.getByRole("button", { name: "Share this question" }).click();
  await expect(page.getByRole("heading", { name: "Doors", level: 3 })).toBeVisible();

  await page.getByRole("button", { name: "End and erase this exercise" }).click();
  await expect(page.getByRole("heading", { name: "End and erase this exercise?" })).toBeVisible();
  await page.getByRole("button", { name: "End and erase this exercise" }).last().click();
  await expect(page.getByRole("heading", { name: "An answer belongs to the question it was given for." })).toBeVisible();

  await page.goto(`/r/${locator}`);
  await expect(page.getByRole("heading", { name: "We can’t open this roster here." })).toBeVisible();
  await expect(page.getByRole("alert")).toBeVisible();
});
