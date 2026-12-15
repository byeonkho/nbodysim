import { expect } from "@playwright/test";
import { journey } from "../lib/kit";

// Follow the prompts on a first visit. The inspector temporarily replaces
// the tour. The gesture step must leave the canvas reachable and tapping
// Build must hand control to the builder.
journey(
  "mobile tour build step: tapping the spotlighted FAB opens the builder and dismisses the tour",
  async (j) => {
    await j.goto("/");
    await j.waitForCanvas();

    // The mobile tour is local-state and shows once the first chunk is buffered
    // (the autorun clip provides it) on a fresh visit (no localStorage). It is
    // NOT advanced by the autorun, so it sits on the welcome step until we tap.
    const tour = j.page.getByRole("dialog", { name: "Intro tour" });
    await tour.waitFor({ state: "visible" });
    // The first chunk can arrive before WebGL draws the first visible frame.
    await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10000 });
    await j.screenshot("tour-welcome");

    // welcome -> inspect -> gestures -> build (3 Next taps). Wait for each step's
    // eyebrow so we advance deterministically rather than on a fixed delay.
    const nextBtn = tour.getByRole("button", { name: "Next" });
    await nextBtn.click(); // -> inspect
    await tour.getByText("Tip", { exact: true }).waitFor({ state: "visible" });
    await j.page.getByRole("button", { name: "Earth", exact: true }).tap();
    await expect(j.page.locator('[aria-label="Intro tour"]')).toHaveCount(0);
    await j.page.getByRole("button", { name: "Close body details" }).tap();
    await expect(
      j.page.getByRole("button", { name: "Close body details" }),
    ).toHaveCount(0);
    await expect(tour).toContainText("Tip");
    await nextBtn.click(); // -> gestures
    await tour
      .getByText("Move around", { exact: true })
      .waitFor({ state: "visible" });
    await expect
      .poll(() =>
        j.page.evaluate(
          () =>
            document.elementFromPoint(innerWidth / 2, innerHeight / 3)?.tagName,
        ),
      )
      .toBe("CANVAS");
    await j.screenshot("gestures");
    await nextBtn.click(); // -> build
    await tour
      .getByText("Build your own", { exact: true })
      .waitFor({ state: "visible" });
    await j.screenshot("tour-build-step");

    const fab = j.page.getByRole("button", { name: "Build simulation" });
    await fab.tap();

    const builderTitle = j.page.getByText("Configure simulation", {
      exact: true,
    });
    await builderTitle.waitFor({ state: "visible" });

    await tour.waitFor({ state: "hidden" });
    await builderTitle.evaluate(async (el) => {
      const drawer = el.closest('[role="dialog"]');
      await Promise.allSettled(
        (drawer?.getAnimations() ?? []).map((a) => a.finished),
      );
    });
    await j.screenshot("builder-open-tour-gone");
  },
  { viewports: ["mobile"] },
);

journey(
  "Build lesson follows the expanded dock on a short landscape screen",
  async (j) => {
    const { page } = j;
    await page.setViewportSize({ width: 640, height: 360 });
    await j.goto("/");
    const tour = page.getByRole("dialog", { name: "Intro tour" });
    for (const label of ["Welcome", "Tip", "Move around"]) {
      await expect(tour).toContainText(label);
      await tour.getByRole("button", { name: "Next" }).tap();
    }
    await expect(tour).toContainText("Build your own");
    const fab = page.getByRole("button", { name: "Build simulation" });
    const before = (await fab.boundingBox())!;
    await page.getByRole("button", { name: "Expand controls" }).tap();
    await expect
      .poll(async () => (await fab.boundingBox())!.y)
      .toBeLessThan(before.y - 50);
    await expect
      .poll(() =>
        fab.evaluate((el) => {
          const ring = document
            .querySelector('[data-testid="mobile-tour-spotlight"]')
            ?.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          return (
            !!ring &&
            Math.abs(r.top - ring.top - 8) < 1 &&
            Math.abs(r.left - ring.left - 8) < 1
          );
        }),
      )
      .toBe(true);
    await expect(tour).toBeInViewport({ ratio: 1 });
    await j.screenshot("expanded-build");
    await fab.tap();
    await expect(
      page.getByText("Configure simulation", { exact: true }),
    ).toBeVisible();
    await expect(tour).toBeHidden();
    await j.expectCanvasPainted();
  },
  { viewports: ["mobile"] },
);
