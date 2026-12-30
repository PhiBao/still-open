import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function expectNoSeriousAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const serious = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
  expect(serious, JSON.stringify(serious.map((v) => ({ id: v.id, help: v.help, nodes: v.nodes.length })))).toEqual([]);
}

test("home and practice room remain readable and accessible at narrow and wide sizes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "An answer belongs to the question it was given for." })).toBeVisible();
  await expectNoSeriousAxe(page);
  await expect(page.getByRole("link", { name: "Read the sanitized proof record" })).toHaveAttribute("href", /proof\/changed-shift\.json/);

  await page.getByRole("button", { name: "Try both roles" }).click();
  await expect(page.getByRole("heading", { name: "Try the change from both sides." })).toBeVisible();
  const form = page.locator("form.new-shift").first();
  await form.getByLabel("Short shift name").fill("Doors");
  await form.getByLabel("Question to the volunteer").fill("Can you cover Friday evening?");
  await form.getByRole("button", { name: "Share this question" }).click();
  await expect(page.getByRole("heading", { name: "Doors", level: 3 })).toBeVisible();
  await expectNoSeriousAxe(page);

  await page.getByRole("button", { name: "Act as volunteer" }).click();
  await expect(page.locator("article.shift-row").first()).toBeVisible();
  await expectNoSeriousAxe(page);

  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
  await expectNoSeriousAxe(page);

  await page.setViewportSize({ width: 320, height: 640 });
  const narrowOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(narrowOverflow).toBe(false);
  await expectNoSeriousAxe(page);
});
