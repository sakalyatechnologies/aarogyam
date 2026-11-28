import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NEW_LOOK_KEY } from "../../lib/new-look.js";
import { PEOPLE, renderPortal } from "../../test/render.js";
import type { GuideIndex } from "../guides/types.js";

const entry = (id: string, title: string, role: GuideIndex["guides"][number]["role"]) => ({ id, title, role, summary: "S.", order: 1, seconds: 60, steps: 5, still: `${id}/01.webp` });
const INDEX: GuideIndex = {
  guides: [
    entry("start-here", "Start here: a tour", "getting-started"),
    entry("book-appointment", "Book an appointment", "front-desk"),
    entry("doctor-tooth-chart", "The tooth chart", "doctor"),
    entry("bill-payment", "Collect a payment", "billing"),
    entry("analytics-practice", "Read the Practice tab", "owner"),
  ],
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(NEW_LOOK_KEY, "1");
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => ((input instanceof Request ? input.url : input.toString()).endsWith("/guides/index.json") ? Promise.resolve(new Response(JSON.stringify(INDEX), { status: 200 })) : real(input, init))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function guideTitles() {
  const body = await screen.findByRole("heading", { name: "Getting started" });
  const panel = body.closest(".st-nl-body");
  if (!(panel instanceof HTMLElement)) throw new Error("no settings body");
  await within(panel).findByText("Start here: a tour");
  return within(panel)
    .getAllByRole("link")
    .map((a) => [a.getAttribute("href"), a.querySelector(".gl-title")?.textContent]);
}

describe("Settings → Guides", () => {
  it("is a You section for the front desk, listing the desk's guides", async () => {
    renderPortal("/settings?tab=guides", { as: PEOPLE.farah });
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getByRole("button", { name: "Guides" }).getAttribute("aria-current")).toBe("page");
    expect(await guideTitles()).toEqual([
      ["/guides/start-here", "Start here: a tour"],
      ["/guides/book-appointment", "Book an appointment"],
      ["/guides/bill-payment", "Collect a payment"],
    ]);
  }, 30_000);

  it("lists the doctor's guides for a doctor, opened from the nav", async () => {
    renderPortal("/settings", { as: PEOPLE.dev });
    await userEvent.click(await screen.findByRole("button", { name: /Sunrise Dental/ }));
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    await userEvent.click(await within(nav).findByRole("button", { name: "Guides" }));
    const titles = (await guideTitles()).map(([, title]) => title);
    expect(titles).toContain("The tooth chart");
    expect(titles).not.toContain("Read the Practice tab");
  }, 30_000);
});
