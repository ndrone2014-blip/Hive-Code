import { expect, test } from "@playwright/test";

test("sign up, take the skill check, edit code and see live warnings", async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto("/register");
  await page.fill("#name", "E2E Tester");
  await page.fill("#email", email);
  await page.fill("#password", "HiveE2eTest123");
  await page.click('button:has-text("Create account")');

  // Onboarding quiz
  await expect(page).toHaveURL(/\/welcome/);
  await page.click("text=Start the skill check");
  for (let i = 0; i < 8; i++) {
    await page.getByRole("radio").nth(1).click();
    await page.click('button:has-text("Next")');
  }
  await page.click('button:has-text("Build websites")');
  await page.click('button:has-text("See my result")');
  await expect(page.getByText("You're set up as")).toBeVisible();

  // Starter project opens in the workspace
  await page.locator("button.btn-primary").first().click();
  await expect(page).toHaveURL(/\/workspace\//, { timeout: 15_000 });
  await expect(page.locator(".monaco-editor")).toBeVisible({ timeout: 20_000 });

  // Break the HTML and expect a live problem
  await page.click(".monaco-editor .view-lines");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await page.keyboard.type("<div>\n</span>\n", { delay: 10 });
  await page.click("text=Problems");
  await expect(page.getByText("has no matching opening")).toBeVisible({ timeout: 10_000 });
});

test("python runs in the browser with program input", async ({ page }) => {
  const email = `e2e-py-${Date.now()}@example.com`;
  await page.goto("/register");
  await page.fill("#email", email);
  await page.fill("#password", "HiveE2eTest123");
  await page.click('button:has-text("Create account")');
  await expect(page).toHaveURL(/\/welcome/);
  await page.click("text=Skip for now");
  const csrf = (await page.context().cookies()).find((c) => c.name === "hive_csrf")!.value;
  const res = await page.request.post("/api/projects", { headers: { "X-CSRF-Token": csrf }, data: { name: "py", language: "python", template: "python" } });
  expect(res.ok()).toBeTruthy();
  const proj = await res.json();
  await page.goto(`/workspace/${proj.id}`);
  await expect(page.locator(".monaco-editor")).toBeVisible({ timeout: 20_000 });
  await page.click(".monaco-editor .view-lines");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await page.keyboard.type('n = input()\nprint("Hi", n)\n', { delay: 10 });
  await page.fill('textarea[placeholder*="Alice"]', "Nolan");
  await page.click('button:has-text("Browser")');
  await page.click('button:has-text("Run")');
  await expect(page.getByText("Hi Nolan")).toBeVisible({ timeout: 45_000 });
});
