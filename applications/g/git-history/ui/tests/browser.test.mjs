import assert from "node:assert/strict";
import test from "node:test";

import { launch, ORIGIN, serve } from "./support/harness.mjs";

// The drawer renders in Remote's page and reaches its backend through
// remote.backend. These checks serve the extension from ui/ and answer its
// backend routes with a fixture workspace.
const skip = process.env.FUTRX_BROWSER_TEST !== "1";

async function open(browser) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await serve(page);
  await page.goto(ORIGIN);
  await page.waitForFunction(() => window.registeredDrawer && window.mountDrawer);
  return { page, errors };
}

test("the toggle appears once a repository is found, and the drawer shows history", { skip }, async () => {
  const browser = await launch();
  try {
    const { page, errors } = await open(browser);
    assert.equal(await page.evaluate(() => window.registeredDrawer.when(window.target)), false);
    await page.waitForFunction(() => window.refreshes === 1);
    assert.equal(await page.evaluate(() => window.registeredDrawer.when(window.target)), true);

    await page.evaluate(() => window.mountDrawer());
    await page.locator(".git-history__file").first().waitFor();
    assert.deepEqual(await page.evaluate(() => window.drawerStatus), {
      label: "workspace / root · c3c3c3c · main",
      active: true,
    });
    assert.equal(await page.locator(".git-history__commit").count(), 3);
    assert.equal(await page.locator(".git-history__commit--selected .git-history__sha").textContent(), "c3c3c3c");
    assert.deepEqual(
      await page.locator(".git-history__repo-meta > span").allTextContents(),
      ["Clean", "/", "/workspace"],
    );
    assert.equal(await page.locator(".git-history__file").count(), 3);
    assert.equal(await page.locator(".git-history__badge--added").textContent(), "new");
    assert.equal(await page.locator(".git-history__switch").isDisabled(), true, "HEAD cannot be switched to");

    // Repository text is shown, never interpreted.
    assert.match(await page.locator(".git-history__commit-title").textContent(), /<img src=x/);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.equal(await page.locator("#drawer img, #drawer script").count(), 0);

    await page.locator(".git-history__file-header").first().click();
    assert.equal(await page.locator(".git-history__file-body").first().isVisible(), false, "a file card collapses");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("switching a clean repository checks out the selected commit", { skip }, async () => {
  const browser = await launch();
  try {
    const { page, errors } = await open(browser);
    await page.evaluate(() => window.mountDrawer());
    await page.locator(".git-history__file").first().waitFor();

    await page.locator('[data-sha="c1c1c1c1c1"]').click();
    await page.waitForFunction(() => window.calls.some(([path, options]) => path === "diff" && options.query.sha === "c1c1c1c1c1"));
    await page.locator(".git-history__switch:not([disabled])").click();
    await page.locator(".git-history__banner", { hasText: "Switched to c1c1c1c." }).waitFor();
    const checkout = await page.evaluate(() => window.calls.find(([path]) => path === "checkout"));
    assert.deepEqual(checkout[1].body, { repo: ".", sha: "c1c1c1c1c1", checkpointMessage: "" });
    assert.equal(checkout[1].projectId, "p1");
    await page.waitForFunction(() => window.drawerStatus?.label === "workspace / root · c1c1c1c · detached");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("a dirty repository is checkpointed before it switches", { skip }, async () => {
  const browser = await launch();
  try {
    const { page, errors } = await open(browser);
    await page.evaluate(() => window.mountDrawer());
    await page.locator(".git-history__file").first().waitFor();

    await page.locator(".git-history__repo").selectOption("packages/app");
    await page.locator('[data-sha="a1a1a1a1a1"]').click();
    await page.locator(".git-history__switch:not([disabled])").click();

    const form = page.locator(".git-history__checkpoint");
    await form.waitFor();
    assert.deepEqual(await page.locator(".git-history__checkpoint-file").allTextContents(), [" M src/app.ts", "?? notes.md"]);
    const message = page.getByLabel("Checkpoint message");
    assert.equal(await message.inputValue(), "Checkpoint before switching to a1a1a1a");
    assert.equal(await page.evaluate(() => window.calls.some(([path]) => path === "checkout")), false);

    await message.fill("Keep my edits");
    await page.getByRole("button", { name: "Save checkpoint and switch" }).click();
    await page.locator(".git-history__banner", { hasText: "Switched to a1a1a1a. Checkpoint f00dfee saved." }).waitFor();
    assert.equal(await form.isVisible(), false);
    const checkout = await page.evaluate(() => window.calls.find(([path]) => path === "checkout"));
    assert.deepEqual(checkout[1].body, { repo: "packages/app", sha: "a1a1a1a1a1", checkpointMessage: "Keep my edits" });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("reopening the drawer reloads the repositories, and cleanup empties it", { skip }, async () => {
  const browser = await launch();
  try {
    const { page, errors } = await open(browser);
    await page.evaluate(() => window.mountDrawer());
    await page.locator(".git-history__file").first().waitFor();
    const reposCalls = () => page.evaluate(() => window.calls.filter(([path]) => path === "repos").length);
    const before = await reposCalls();

    await page.evaluate(() => { document.getElementById("drawer").style.width = "0px"; });
    await page.waitForTimeout(100);
    await page.evaluate(() => { document.getElementById("drawer").style.width = "820px"; });
    await page.waitForFunction((count) => window.calls.filter(([path]) => path === "repos").length > count, before);

    await page.evaluate(() => window.cleanup());
    assert.equal(await page.locator("#drawer > *").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
