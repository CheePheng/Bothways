/**
 * Drives the built demo in a browser at desktop and phone sizes: it must start in sync, survive
 * every "What happens if" situation (answering the decision it asks for), be back in sync after
 * fast-forwarding to the 10-minute check, and log no errors.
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

const SITUATIONS = [
  "Two people edit the same deal",
  "The project board goes offline",
  "A save gets cut off",
  "The board gets overloaded",
  "Someone renames a status",
  "A change notice goes missing",
  "A notice arrives twice",
  "Notices arrive out of order",
  "Someone sends a fake notice",
  "Bothways restarts mid-copy",
];
const IN_SYNC = /^All \d+ deals are in sync$/;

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
      .filter({ hasText: /in sync|differ|decision|restarting|Copying|match/ })
      .first()
      .textContent()
      .then((text) => (text ?? "").trim());
  const fastForward = () =>
    page.getByRole("button", { name: "Fast-forward 10 minutes" }).first().click();

  const first = await status();
  if (!IN_SYNC.test(first)) problems.push(`${name}: starts as "${first}"`);
  await page.screenshot({ path: `${out}/${name}-start.png` });

  for (const title of SITUATIONS) {
    await page.getByRole("button", { name: new RegExp(`^${title}`) }).click();
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(2_000);
  await fastForward();
  await page.waitForTimeout(500);

  // Renaming a status asks for a decision; answer it.
  const decide = page.getByRole("button", { name: "Use this status" });
  if ((await decide.count()) === 0) problems.push(`${name}: no decision was asked for`);
  else await decide.click();
  await page.waitForTimeout(1_000);
  await fastForward();

  let last = "";
  for (let i = 0; i < 40; i++) {
    last = await status();
    if (IN_SYNC.test(last)) break;
    await page.waitForTimeout(500);
  }
  if (!IN_SYNC.test(last)) problems.push(`${name}: ends as "${last}"`);
  await page.screenshot({ path: `${out}/${name}-end.png`, fullPage: true });

  const proof = await page
    .getByRole("heading", { name: /^Tested on [\d,]+ simulated work sessions$/ })
    .count();
  if (proof !== 1) problems.push(`${name}: the reliability section is missing`);
  await page.close();
}

await browser.close();
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("smoke test passed: desktop and phone, every situation, back in sync");
