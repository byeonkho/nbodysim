import { afterEach, expect, it, vi } from "vitest";
import { readPreference, writePreference } from "./preferences";

afterEach(() => vi.unstubAllGlobals());

it("leaves preferences unset without browser storage", () => {
  vi.stubGlobal("window", {
    get localStorage() {
      throw new Error("blocked");
    },
  });
  expect(readPreference("camera")).toBeNull();
  writePreference("camera", "free");
});

it("can read saved preferences when writing fails", () => {
  vi.stubGlobal("window", {
    localStorage: {
      getItem: () => "top-down",
      setItem: () => {
        throw new Error("full");
      },
    },
  });
  writePreference("camera", "free");
  expect(readPreference("camera")).toBe("top-down");
});
