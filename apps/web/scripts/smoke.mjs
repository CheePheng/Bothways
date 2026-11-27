/**
 * Drives the built demo in a browser at desktop and phone sizes: it must start in step, survive
 * every break button, end in step again after catch-up, and log no errors.
 *
 *   npm run e2e -w @bothways/web -- http://localhost:4173/
 *
 * Locally it uses the installed Edge; in CI, Playwright's Chromium.
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const url = process.argv[2] ?? "http://localhost:4173/";
const out = "test-results/smoke";
mkdirSync(out, { recursive: true });

const BUTTONS = [
  "Send an update twice",
  "Deliver updates out of order",
  "Lose an update",
  "Send a forged update",
  "Lose an app's answer",
  "Overload the boards",
  "Take the boards down for 2 minutes",
  "Edit both apps at once",
  "Crash the sync mid-job",
];

const browser = await chromium.launch(process.env.CI ? {} : { channel: "msedge" });
const problems = [];

for (const [name, width, height] of [
  ["desktop", 1440, 900],
  ["phone", 390, 844],
]) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on("pageerror", (e) => problems.push(`${name}: page error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`${name}: console error: ${m.text()}`);
  });
  await page.goto(url, { waitUntil: "networkidle" });
  const status = () =>
    page
      .locator("p[aria-live=polite]")
      .filter({ hasText: /In step|Catching up|Out of step|Needs a person|down/ })
      .first()
      .textContent()
      .then((text) => (text ?? "").trim());

  const first = await status();
  if (!/^In step: all \d+ deals match$/.test(first)) problems.push(`${name}: starts as "${first}"`);
  await page.screenshot({ path: `${out}/${name}-start.png` });

  await page.getByRole("button", { name: "60×" }).click();
  for (const label of BUTTONS) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(4_000);
  await page.getByRole("button", { name: "Skip to the next catch-up" }).click();

  let last = "";
  for (let i = 0; i < 40; i++) {
    last = await status();
    if (/^In step: all \d+ deals match$/.test(last)) break;
    await page.waitForTimeout(500);
  }
  if (!/^In step: all \d+ deals match$/.test(last)) problems.push(`${name}: ends as "${last}"`);
  await page.screenshot({ path: `${out}/${name}-end.png`, fullPage: true });

  const proof = await page.getByRole("heading", { name: /^Tested on [\d,]+ random runs$/ }).count();
  if (proof !== 1) problems.push(`${name}: the proof section is missing`);
  await page.close();
}

await browser.close();
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("smoke test passed: desktop and phone, every break button, back in step");
