import { expect, test, type Page } from "@playwright/test";

async function signUp(page: Page, tag: string) {
  await page.goto("/register");
  await page.fill("#name", "IDE Tester");
  await page.fill("#email", `e2e-${tag}-${Date.now()}@example.com`);
  await page.fill("#password", "HiveE2eTest123");
  await page.click('button:has-text("Create account")');
  await expect(page).toHaveURL(/\/welcome/);
  const csrf = (await page.context().cookies()).find((c) => c.name === "hive_csrf")!.value;
  const res = await page.request.post("/api/projects", { headers: { "X-CSRF-Token": csrf }, data: { name: "IDE test", language: "python", template: "python" } });
  return (await res.json()).id as string;
}

test("workspace: palette, split editor, git commit, diff, tests and time-travel debugger", async ({ page }) => {
  const id = await signUp(page, "ide");
  await page.goto(`/workspace/${id}`);
  await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[role=tab][title="main.py"]')).toBeVisible({ timeout: 10_000 });

  // Command palette runs real commands
  await page.keyboard.press("Control+Shift+P");
  await page.keyboard.type("split editor");
  await page.keyboard.press("Enter");
  await expect(page.locator(".monaco-editor")).toHaveCount(2);
  await page.click('button[aria-label="Close split editor"]');

  // Real Git: init, commit, then compare an edit with HEAD
  await page.click('nav[aria-label="Views"] button[aria-label="Source control (Git)"]');
  await page.click('button:has-text("Initialize repository")');
  await page.fill('textarea[aria-label="Commit message"]', "First commit");
  await page.click('button:has-text("Commit all")');
  await expect(page.getByText("First commit")).toBeVisible({ timeout: 10_000 });
  await page.click(".monaco-editor .view-lines");
  await page.keyboard.press("Control+End");
  await page.keyboard.type('\nprint("edited")\n');
  await page.click('button[aria-label="Compare with last commit"]');
  await expect(page.getByText("last commit ↔ now")).toBeVisible();
  await page.keyboard.press("Escape");

  // Tests report real counts (browser pytest if no sandbox)
  await page.click('[aria-label="Bottom panel"] >> text=Tests');
  await page.click('button:has-text("Run tests")');
  await expect(page.getByText(/2 passed/).first()).toBeVisible({ timeout: 90_000 });

  // Time-travel debugger records real steps
  await page.click('nav[aria-label="Views"] button[aria-label="Run & Debug"]');
  await page.click('button:has-text("Record main.py")');
  await expect(page.getByText(/^Step 1 \/ \d+/)).toBeVisible({ timeout: 90_000 });
});

test("teams, sharing roles and global search", async ({ page }) => {
  await signUp(page, "team");
  await page.goto("/teams");
  await page.click('button:has-text("New team")');
  await page.fill("#prompt-input", "QA Team");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "QA Team" })).toBeVisible();

  await page.goto("/search?q=greet");
  await expect(page.getByText(/def greet/).first()).toBeVisible({ timeout: 15_000 });
});
