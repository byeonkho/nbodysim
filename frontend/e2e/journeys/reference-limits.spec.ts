import { expect } from "@playwright/test";
import { journey, type Journey } from "../lib/kit";

async function configure({ page }: Journey) {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("I'll explore solo").click();
  await button("Sim setup").click();
  const setup = page.getByRole("dialog", { name: "Configure simulation" });
  await button("Clear").click();
  const select = (name: string) =>
    setup.getByRole("button", { name, exact: true }).click();
  return { button, setup, select };
}

journey(
  "Drift keeps valid samples near the last reference date",
  async (j) => {
    const { page } = j;
    await j.goto("/");
    const { button, setup, select } = await configure(j);
    await select("Sun");
    await select("Earth");
    await setup
      .locator('input[type="datetime-local"]')
      .fill("2149-12-01T00:00");
    const sizes: number[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/ground-truth"))
        sizes.push(r.postDataJSON().referenceEpochs.length);
    });
    await button("Run simulation").click();
    await j.waitForRequest("POST", /\/chunk$/, 200);
    await button("Pause").click();
    const track = page.getByTestId("desktop-scrubber");
    const seek = async (fraction: number) =>
      track.click({
        position: { x: (await track.boundingBox())!.width * fraction, y: 24 },
      });
    await seek(0);
    await button("Earth").click();
    await button("Drift").click();
    await j.waitForRequest("POST", /\/ground-truth$/, 200);
    const comparison = page.locator('[data-tour="difference"]');
    await expect(comparison).toContainText("km");
    expect(sizes).toEqual([125]);
    await seek(0.8);
    await expect(comparison).toContainText("Outside reference dates");
    await comparison.scrollIntoViewIfNeeded();
    await j.screenshot("outside");
    await seek(0);
    await expect(comparison).toContainText("km");
    expect(sizes).toEqual([125]);
    await j.expectCanvasPainted();
    await j.screenshot("restored");
  },
  { viewports: ["desktop"] },
);

journey(
  "Earth at the origin has no reference angle",
  async (j) => {
    await j.goto("/");
    const { button, setup, select } = await configure(j);
    await select("Earth");
    await select("Mars");
    await setup
      .getByRole("combobox", { name: "Reference frame" })
      .selectOption({ label: "Geocentric" });
    await button("Run simulation").click();
    await j.waitForRequest("POST", /\/chunk$/, 200);
    await button("Pause").click();
    await button("Earth").click();
    await button("Drift").click();
    await j.waitForRequest("POST", /\/ground-truth$/, 200);
    const panel = j.page.locator('[data-tour="difference"]');
    await expect(panel).toContainText("km");
    await expect(panel.getByText("Angle off").locator("..")).toContainText("—");
    await j.page.mouse.move(50, 400);
    await j.screenshot("origin");
    await j.expectCanvasPainted();
  },
  { viewports: ["desktop"] },
);
