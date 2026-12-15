import { expect } from "@playwright/test";
import { journey } from "../lib/kit";

journey(
  "Replacement run drops old distances and stops at the first sample",
  async (j) => {
    const { page } = j;
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await j.goto("/");
    const tour = page.getByRole("dialog", { name: "Intro tour" });
    await tour.getByRole("button", { name: /explore solo|^Skip$/i }).click();
    const desktop = await page.getByTestId("open-sim-setup").isVisible();
    await button("Pause").click();
    const bar = page.getByTestId(
      desktop ? "desktop-scrubber" : "mobile-scrubber",
    );
    await bar.click({
      position: { x: (await bar.boundingBox())!.width * 0.87, y: 24 },
    });
    const mars = page.locator('[data-scene-label="MARS"]');
    await expect(mars).toContainText("AU");
    await button(desktop ? "Sim setup" : "Build simulation").click();
    const setup = page.getByRole("dialog", { name: "Configure simulation" });
    await button("Clear").click();
    for (const name of ["Mars", "Jupiter"])
      await setup.getByRole("button", { name, exact: true }).click();
    await setup
      .getByRole("combobox", { name: "Reference frame" })
      .selectOption({ label: "Solar-system barycenter" });
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      "**/api/simulation/chunk",
      async (route) => {
        await hold;
        await route.continue();
      },
      { times: 1 },
    );
    await button("Run simulation").click();
    try {
      await expect(setup).toBeHidden();
      await j.waitForRequest("POST", /\/initialize$/, 200);
      await button(desktop ? "Decrease speed" : "slow down").click();
      await expect(mars).toBeHidden();
    } finally {
      release();
    }
    await j.waitForRequest("POST", /\/chunk$/, 200);
    await expect(button("Play forward")).toBeVisible();
    await expect(mars).toHaveCount(1);
    await expect(page.locator("[data-scene-label]")).toHaveCount(2);
    for (const label of await page.locator("[data-scene-label]").all())
      await expect(label).not.toContainText("AU");
    if (desktop) {
      // A hidden placement must override visibility left by the old run.
      await expect
        .poll(() =>
          page
            .locator("[data-scene-label]:visible")
            .evaluateAll((labels) =>
              labels.every(
                (label) =>
                  label.getBoundingClientRect().bottom <= innerHeight - 120,
              ),
            ),
        )
        .toBe(true);
    }
    await j.screenshot("replacement");
    await button("Mars").click();
    await expect(page.getByText("Range to Sun")).toHaveCount(0);
    await expect(page.getByText(/Include the Sun/)).toBeVisible();
    if (desktop) {
      await button("Replay the intro tour").click();
      await button("Take the tour").click();
      await button("Next").click();
      await expect(tour).toContainText("Include the Sun");
    } else {
      await expect(page.getByText("Orbit size")).toHaveCount(0);
      const dock = page.locator(".mobile-dock");
      const sheet = page.locator(".mobile-details");
      await expect
        .poll(async () => {
          const rect = await sheet.boundingBox();
          const controls = await dock.boundingBox();
          return !!rect && !!controls && rect.y + rect.height <= controls.y + 1;
        })
        .toBe(true);
    }
    await j.screenshot("missing-parent");
    await j.expectCanvasPainted();
  },
);
