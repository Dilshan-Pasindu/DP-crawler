import { expect, test } from "@playwright/test";

function success(data: Record<string, unknown>) {
  return { success: true, data, error: null, timestamp: "2026-12-14T00:00:00.000Z" };
}

test("GitHub URL analysis suggests and applies a feature scope", async ({ page }) => {
  let requestBody: Record<string, unknown> | undefined;
  await page.route("**/api/git/impact", async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(success({
        repoRoot: "https://github.com/acme/shop",
        branch: "main",
        baseRef: "base123",
        headRef: "head123",
        changedFiles: [{ path: "app/checkout/page.tsx", status: "modified", source: "commit-range" }],
        impactedAreas: [{ area: "checkout", files: ["app/checkout/page.tsx"], suggestedPaths: ["/checkout"], confidence: "inferred" }],
        suggestedFeatureScope: { featureLabel: "Feature: checkout", includePaths: ["/checkout"], excludePaths: [] },
        notes: ["Review inferred routes against the running application."],
      })),
    });
  });

  await page.goto("/crawls/new");
  await page.getByRole("button", { name: /2\. Scope/ }).click();
  await page.getByRole("textbox", { name: "Local repository path or public GitHub URL" }).fill("https://github.com/acme/shop");
  await page.getByRole("button", { name: "Analyze Git Impact" }).click();
  await expect(page.getByText("Source: https://github.com/acme/shop", { exact: false })).toBeVisible();
  expect(requestBody?.repoPath).toBe("https://github.com/acme/shop");
  await page.getByRole("button", { name: "Apply Suggested Scope" }).click();
  await expect(page.getByPlaceholder("/cart, /checkout")).toHaveValue("/checkout");
});

test("pull request number selects the PR change set and displays its commit", async ({ page }) => {
  let requestBody: Record<string, unknown> | undefined;
  await page.route("**/api/git/impact", async (route) => {
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(success({
        repoRoot: "https://github.com/acme/shop",
        branch: "main",
        baseRef: "base42",
        headRef: "head42",
        pullRequestNumber: 42,
        changedFiles: [{ path: "app/checkout/page.tsx", status: "modified", source: "commit-range" }],
        impactedAreas: [{ area: "checkout", files: ["app/checkout/page.tsx"], suggestedPaths: ["/checkout"], confidence: "inferred" }],
        suggestedFeatureScope: { featureLabel: "Feature: checkout", includePaths: ["/checkout"], excludePaths: [] },
        notes: [],
      })),
    });
  });

  await page.goto("/crawls/new");
  await page.getByRole("button", { name: /2\. Scope/ }).click();
  await page.getByRole("textbox", { name: "Local repository path or public GitHub URL" }).fill("https://github.com/acme/shop");
  await page.getByRole("spinbutton", { name: "GitHub pull request number" }).fill("42");
  await expect(page.getByRole("textbox", { name: "Git comparison head ref or commit SHA" })).toBeDisabled();
  await page.getByRole("button", { name: "Analyze Git Impact" }).click();
  expect(requestBody?.pullRequestNumber).toBe(42);
  await expect(page.getByText("Source: https://github.com/acme/shop", { exact: false })).toContainText("PR #42");
  await expect(page.getByText("Source: https://github.com/acme/shop", { exact: false })).toContainText("Head: head42");
});

test("unmappable GitHub changes do not apply an unrestricted scope", async ({ page }) => {
  await page.route("**/api/git/impact", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(success({
        repoRoot: "https://github.com/acme/shop",
        branch: "main",
        headRef: "head123",
        changedFiles: [{ path: "README.md", status: "modified", source: "commit-range" }],
        impactedAreas: [{ area: "README.md", files: ["README.md"], suggestedPaths: [], confidence: "inferred" }],
        suggestedFeatureScope: { featureLabel: "Feature: README.md", includePaths: [], excludePaths: [] },
        notes: ["Enter includePaths manually."],
      })),
    });
  });

  await page.goto("/crawls/new");
  await page.getByRole("button", { name: /2\. Scope/ }).click();
  await page.getByRole("textbox", { name: "Local repository path or public GitHub URL" }).fill("https://github.com/acme/shop");
  await page.getByRole("button", { name: "Analyze Git Impact" }).click();
  await expect(page.getByRole("button", { name: "Apply Suggested Scope" })).toBeDisabled();
  await expect(page.getByPlaceholder("/cart, /checkout")).toHaveValue("");
  await expect(page.getByText("Changed code found, but no browser paths were inferred.", { exact: false })).toBeVisible();
});

test("React Native PR shows changed screens without claiming browser routes", async ({ page }) => {
  await page.route("**/api/git/impact", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(success({
        repoRoot: "https://github.com/Dilshan-Pasindu/Pet-Care",
        branch: "main",
        pullRequestNumber: 8,
        changedFiles: [
          { path: "frontend/src/functions/function1-pets/screens/AddPetScreen.tsx", status: "modified", source: "commit-range" },
          { path: "frontend/src/screens/auth/RegisterScreen.tsx", status: "modified", source: "commit-range" },
        ],
        impactedAreas: [
          { area: "function1-pets", files: ["frontend/src/functions/function1-pets/screens/AddPetScreen.tsx"], suggestedPaths: [], confidence: "inferred" },
          { area: "auth", files: ["frontend/src/screens/auth/RegisterScreen.tsx"], suggestedPaths: [], confidence: "inferred" },
        ],
        suggestedFeatureScope: { featureLabel: "Git Impact (function1-pets, auth)", includePaths: [], excludePaths: [] },
        notes: ["Screen names in native or Expo apps are not URL routes."],
      })),
    });
  });

  await page.goto("/crawls/new");
  await page.getByRole("button", { name: /2\. Scope/ }).click();
  await page.getByRole("textbox", { name: "Local repository path or public GitHub URL" }).fill("https://github.com/Dilshan-Pasindu/Pet-Care");
  await page.getByRole("spinbutton", { name: "GitHub pull request number" }).fill("8");
  await page.getByRole("button", { name: "Analyze Git Impact" }).click();
  await expect(page.getByText("Affected code areas", { exact: true })).toBeVisible();
  await expect(page.getByText("function1-pets (1)")).toBeVisible();
  await expect(page.getByText("Changed screen files (not verified URL routes)")).toBeVisible();
  await expect(page.getByText("Add Pet", { exact: true })).toBeVisible();
  await expect(page.getByText("Register", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply Suggested Scope" })).toBeDisabled();
  await expect(page.getByText("Changed screens found, but no browser paths were inferred.", { exact: false })).toBeVisible();
});

test("GitHub analysis errors appear beside the source field", async ({ page }) => {
  await page.route("**/api/git/impact", async (route) => {
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ success: false, data: null, error: { code: "GIT_IMPACT_ERROR", message: "GitHub repository or ref was not found.", correlationId: "test" } }),
    });
  });

  await page.goto("/crawls/new");
  await page.getByRole("button", { name: /2\. Scope/ }).click();
  await page.getByRole("textbox", { name: "Local repository path or public GitHub URL" }).fill("https://github.com/acme/missing");
  await page.getByRole("button", { name: "Analyze Git Impact" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "GitHub repository or ref was not found." })).toBeVisible();
});
