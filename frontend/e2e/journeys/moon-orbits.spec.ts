import { expect } from "@playwright/test";
import { journey } from "../lib/kit";

journey("Full system shows Charon's orbit from the offline clip", async (j) => {
  await j.goto("/");
  const tour = j.page.getByRole("dialog", { name: /intro tour/i });
  await tour.getByRole("button", { name: /explore solo|^Skip$/i }).click();
  const desktop = await j.page.getByTestId("open-sim-setup").isVisible();
  const button = (name: string | RegExp) =>
    j.page.getByRole("button", { name });
  if (desktop) await j.page.getByTestId("open-sim-setup").click();
  else await button("Build simulation").click();
  await button("Full system").click();
  await button("Run simulation").click();
  await j.waitForRequest("GET", /clip-full-v4-science3\.bin/, 200);
  await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(40);
  await button(/^pause$/i).click();
  if (desktop) {
    await expect(button("Open sim setup")).toContainText("173 s");
    await button(/Moons 22/).click();
  }
  await button(/^Charon$/i).click();
  if (desktop) {
    await j.page.keyboard.press("Escape");
    await expect(j.page.getByText("6.38 d", { exact: true })).toBeVisible();
  } else
    await expect(j.page.getByText("Orbit size").locator("+ dd")).toHaveText(
      /19,58\d km/,
    );
  await j.expectCanvasPainted();
  await j.screenshot("charon-orbit");
  j.expectNoRequest("POST", /\/api\/simulation\//);
});

journey(
  "custom Inner system reports the live step even at high quality",
  async (j) => {
    await j.goto("/");
    const tour = j.page.getByRole("dialog", { name: /intro tour/i });
    await tour.getByRole("button", { name: /explore solo|^Skip$/i }).click();
    await j.page.getByTestId("open-sim-setup").click();
    await j.page.getByRole("button", { name: "Inner system" }).click();
    await j.page.getByRole("radio", { name: "High", exact: true }).click();
    await j.page.getByTestId("run-sim").click();
    await j.waitForRequest("POST", /\/initialize$/, 200);
    await j.waitForRequest("POST", /\/chunk$/, 200);
    await expect(
      j.page.getByRole("button", { name: "Open sim setup" }),
    ).toContainText("173 s");
    await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(8);
    await j.expectCanvasPainted();
    await j.screenshot("live-moon-step");
  },
  { viewports: ["desktop"] },
);
