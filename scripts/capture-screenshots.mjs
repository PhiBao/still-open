import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const baseURL = "https://neighborly-hawk-255.convex.site";
const outDir = join(process.cwd(), "docs", "screenshots");
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  baseURL,
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1.5,
});
const page = await context.newPage();

await page.goto("/");
await page.getByRole("heading", { name: "An answer belongs to the question it was given for." }).waitFor();
await page.screenshot({ path: join(outDir, "home.png"), fullPage: false });

await page.getByRole("button", { name: "Try both roles" }).click();
await page.getByRole("heading", { name: "Try the change from both sides." }).waitFor();
const form = page.locator("form.new-shift").first();
await form.getByLabel("Short shift name").fill("Doors");
await form.getByLabel("Question to the volunteer").fill("Can you cover Friday evening?");
await form.getByRole("button", { name: "Share this question" }).click();
await page.getByRole("heading", { name: "Doors", level: 3 }).waitFor();

await page.getByRole("button", { name: "Act as volunteer" }).click();
const item = page.locator("article.shift-row").first();
await item.getByLabel(/Add a note or correction/).fill("Only if I can leave by six thirty.");
await item.getByLabel("Keep this draft on this device").check();
await item.getByRole("button", { name: "I’ll answer later" }).click();
await page.getByRole("button", { name: "Act as organizer" }).click();
await item.getByRole("button", { name: "Change this shift" }).click();
await item.getByLabel("Question to the volunteer").fill("Can you cover Saturday evening?");
await item.getByRole("button", { name: "Share changed question" }).click();
await page.getByRole("button", { name: "Act as volunteer" }).click();
await page.getByRole("heading", { name: "This question changed before you answered." }).waitFor();
await page.locator(".change-review").scrollIntoViewIfNeeded();
await page.waitForTimeout(250);
await page.screenshot({ path: join(outDir, "changed-question.png"), fullPage: false });

await page.getByRole("button", { name: "I’ve read request 2 — continue" }).click();
await page.getByRole("button", { name: "Send my earlier yes for request 1 only" }).click();
await page.getByText("Your earlier reply is saved under its own request.").waitFor();
const reply = page.locator(".reply-panel textarea");
await reply.fill("Saturday doesn’t work. Could we do Sunday?");
await page.getByRole("button", { name: "Yes, I can cover this" }).click();
await page.getByRole("heading", { name: "Your note has not been sent." }).waitFor();
await page.locator(".yes-choice").scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: join(outDir, "correction-choice.png"), fullPage: false });

await page.getByRole("button", { name: "Send correction and leave open" }).click();
await page.getByText("Correction sent for request 2.").waitFor();
await page.getByRole("button", { name: "Act as organizer" }).click();
await item.getByRole("button", { name: "Offer a different shift" }).click();
await item.getByLabel("Question to the volunteer").fill("Can you cover Sunday afternoon?");
await item.getByRole("button", { name: "Share changed question" }).click();
await page.getByRole("button", { name: "Act as volunteer" }).click();
await page.getByRole("button", { name: "I’ve read request 3 — continue" }).click();
await page.getByRole("button", { name: "Yes, I can cover this" }).click();
await page.getByRole("button", { name: "Act as organizer" }).click();
await item.getByRole("button", { name: "Save as covered" }).click();
await item.getByText("Covered", { exact: true }).waitFor();
await page.getByRole("button", { name: "Act as volunteer" }).click();
await page.getByText("The organizer saved this assignment.").waitFor();
await item.scrollIntoViewIfNeeded();
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(250);
await page.screenshot({ path: join(outDir, "covered.png"), fullPage: false });

await page.locator(".revision-history").scrollIntoViewIfNeeded();
await page.waitForTimeout(250);
await page.screenshot({ path: join(outDir, "history.png"), fullPage: false });

await browser.close();
console.log("screenshots written to", outDir);
