import { expect, test } from "@playwright/test";

test("typed entry stays usable regardless of voice availability", async ({ page }) => {
  const healthResponse = await page.request.get("/api/health");
  const health = (await healthResponse.json()) as { speechEnabled?: boolean };
  await page.goto("/");
  await page.getByRole("button", { name: "Try both roles" }).click();
  await expect(page.getByRole("heading", { name: "Try the change from both sides." })).toBeVisible();
  if (health.speechEnabled) {
    await expect(page.getByRole("button", { name: "Speak one question" })).toBeVisible();
  } else {
    await expect(page.getByText("Voice transcription is not enabled here. Type the question instead.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Speak one question" })).toHaveCount(0);
  }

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
