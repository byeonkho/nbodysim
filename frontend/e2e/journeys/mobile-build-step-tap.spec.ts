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
