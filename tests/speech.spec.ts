import { expect, test } from "@playwright/test";

test("typed entry stays usable when voice transcription is disabled", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try both roles" }).click();
  await expect(page.getByRole("heading", { name: "Try the change from both sides." })).toBeVisible();
  await expect(page.getByText("Voice transcription is not enabled here. Type the question instead.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Speak one question" })).toHaveCount(0);

  const form = page.locator("form.new-shift").first();
  await form.getByLabel("Short shift name").fill("Doors");
  await form.getByLabel("Question to the volunteer").fill("Can you cover Friday evening?");
  await form.getByRole("button", { name: "Share this question" }).click();
  await expect(page.getByRole("heading", { name: "Doors", level: 3 })).toBeVisible();

  await page.getByRole("button", { name: "Act as volunteer" }).click();
  await expect(page.getByText("Practice · one person, both seats")).toBeVisible();
  await page.getByRole("button", { name: "I’ll answer later" }).click();
  await expect(page.getByText("You chose to answer later.")).toBeVisible();
});
