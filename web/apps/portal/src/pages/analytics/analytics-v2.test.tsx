/* eslint-disable @typescript-eslint/consistent-type-assertions -- stub reports use branded ids and paise */
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { cloneElement, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { failure, type Analytics, type ApiClient, type AnalyticsQuery, type Collections } from "@aarogyam/api-client";
import { ROLES } from "@aarogyam/api-client/fake";

import { NEW_LOOK_KEY } from "../../lib/new-look.js";
import { NOW, PEOPLE, fakeApi, renderPortal } from "../../test/render.js";
import { pickDate } from "../../test/date-picker.js";
import { SHOW_MONEY_KEY } from "../today/v2/money.js";
import { addDays, daysBetween } from "./v2/range.js";

// jsdom has no layout, so ResponsiveContainer would measure 0×0 and draw nothing: give charts a size.
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) =>
      isValidElement<{ width?: number; height?: number }>(children) ? cloneElement(children, { width: 600, height: 240 }) : null,
  };
});

/** Dr Dev with analytics.view but not finance.view. */
const doctorWithAnalytics = () =>
  fakeApi((fixtures) => {
    const membership = fixtures.memberships.find((m) => m.user_id === PEOPLE.dev && m.role.key === "doctor");
    if (membership !== undefined) membership.role = { ...ROLES.doctor, permissions: [...ROLES.doctor.permissions, "analytics.view"] };
  });

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

describe("Analytics (New look)", () => {
  beforeEach(() => {
    // The page's today must match the fake backend's clock, or the six-week expense window drifts
    // past the seeded data as the real date moves on.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    localStorage.clear();
    localStorage.setItem(NEW_LOOK_KEY, "1");
  });

  it("opens on Practice with patients, procedures, chair use and the shared heatmap", async () => {
    renderPortal("/analytics", { as: PEOPLE.asha });
    const kpis = await screen.findByRole("list", { name: "Practice totals for the range" });
    expect(within(kpis).getByText("Patients seen")).toBeTruthy();
    for (const title of ["Procedures", "Chair use", "New and returning patients", "Busy hours", "Age", "Chair time"]) {
      expect(screen.getByRole("heading", { name: title, level: 2 })).toBeTruthy();
    }
    const heat = screen.getByRole("table", { name: "Visits by weekday and hour" });
    expect(within(heat).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(screen.getByRole("tab", { name: "Practice" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("heading", { name: "Income vs expenses" })).toBeNull();
  });

  /** Stubs the report: the fake's own, changed by `patch`. */
  const withReport = (patch: (report: Analytics) => void) => (client: ApiClient): ApiClient => {
    const real = client.getAnalytics.bind(client);
    client.getAnalytics = async (...args) => {
      const result = await real(...args);
      if (result.ok) patch(result.value);
      return result;
    };
    return client;
  };
  const withCollections = (patch: (c: Collections) => void) => (client: ApiClient): ApiClient => {
    const real = client.getCollections.bind(client);
    client.getCollections = async (...args) => {
      const result = await real(...args);
      if (result.ok) patch(result.value);
      return result;
    };
    return client;
  };

  it("draws chair occupancy as a heatmap, one row per chair and one column per hour", async () => {
    const wrap = withReport((r) => {
      const [a, b] = r.chairs;
      r.occupancy = {
        by_weekday_hour: [],
        by_chair_hour: [
          { room_id: a?.id ?? "", hour: 9, booked_minutes: 120, appointments: 3 },
          { room_id: a?.id ?? "", hour: 10, booked_minutes: 30, appointments: 1 },
          { room_id: b?.id ?? "", hour: 10, booked_minutes: 60, appointments: 2 },
        ],
      } as never;
    });
    renderPortal("/analytics", { as: PEOPLE.asha, wrap });
    const heat = await screen.findByRole("table", { name: "Booked minutes by chair and hour" });
    expect(within(heat).getAllByRole("rowheader")).toHaveLength(2);
    expect(within(heat).getAllByRole("columnheader")).toHaveLength(2);
  });

  it("shows the Offers card with counts per kind and says so when there are none", async () => {
    const wrap = (client: ApiClient): ApiClient => {
      const real = client.getOfferReport.bind(client);
      client.getOfferReport = async (...args) => {
        const result = await real(...args);
        if (result.ok) {
          result.value.by_purpose = [{ purpose: "patient_offer", issued: 4, redeemed: 3, reversed: 1, discount_paise: 120000 as never, revenue_paise: null }];
          result.value.new_patients_referred = 2;
        }
        return result;
      };
      return client;
    };
    renderPortal("/analytics", { as: PEOPLE.asha, wrap });
    await screen.findByRole("heading", { name: "Offers" });
    const row = (await screen.findByRole("rowheader", { name: "Patient offers" })).closest("tr");
    if (row === null) throw new Error("no row");
    expect(within(row).getAllByRole("cell").slice(0, 3).map((c) => c.textContent)).toEqual(["4", "3", "1"]);
    expect(screen.getByText(/2 new patients came through a friend's code/)).toBeTruthy();
  });

  it("shows an empty state, not a heatmap, when the report has no occupancy", async () => {
    renderPortal("/analytics", { as: PEOPLE.asha, wrap: withReport((r) => { r.occupancy = { by_chair_hour: [], by_weekday_hour: [] }; }) });
    await screen.findByRole("heading", { name: "Chair occupancy" });
    expect(screen.getByText("No chair bookings in this range")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Booked minutes by chair and hour" })).toBeNull();
  });

  it("shows rupees per procedure kind only where the API sent them", async () => {
    const wrap = withReport((r) => {
      r.procedures_by_category = [
        { key: "endodontics", count: 3, amount_paise: 450000 },
        { key: "scaling", count: 2, amount_paise: null },
      ] as never;
    });
    renderPortal("/analytics", { as: PEOPLE.asha, wrap });
    const legend = await screen.findByRole("list", { name: "Procedures" });
    expect(within(legend).getByText(/3 \(60%\) · ₹4,500/)).toBeTruthy();
    expect(within(legend).getByText(/^2 \(40%\)$/)).toBeTruthy();
  });

  it("splits patients by sex, chair time and booked against walk-in visits", async () => {
    const wrap = withReport((r) => {
      r.chair_time = { treatment: 300, consult: 100, admin: 0 };
      r.visit_sources = { booked: 30, walk_in: 10 };
    });
    renderPortal("/analytics", { as: PEOPLE.asha, wrap });
    expect(within(await screen.findByRole("list", { name: "Sex" })).getByText("Female")).toBeTruthy();
    const time = await screen.findByRole("list", { name: "Chair time" });
    expect(within(time).getByText(/300 \(75%\)/)).toBeTruthy();
    expect(within(time).queryByText("Admin")).toBeNull();
    const src = await screen.findByRole("list", { name: "Booked or walk-in" });
    expect(within(src).getByText(/10 \(25%\)/)).toBeTruthy();
  });

  it("compares collected with the previous period and shows the discount given", async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    const patch = withCollections((c) => {
      c.previous = { from: c.from, to: c.to, collected_paise: 100000, payments: 2, by_method: [], invoiced_paise: 0, invoices: 0, discount_paise: 0 } as never;
      c.discount_paise = 25000 as never;
      c.collected_paise = 150000 as never;
    });
    const wrap = (client: ApiClient): ApiClient => {
      const inner = patch(client);
      const get = inner.getCollections.bind(inner);
      inner.getCollections = (...args) => {
        calls.push(args[0]);
        return get(...args);
      };
      return inner;
    };
    renderPortal("/analytics?tab=money", { as: PEOPLE.asha, wrap });
    await user.click(await screen.findByRole("button", { name: "Show income" }));
    expect(await screen.findByText("+50% vs previous period")).toBeTruthy();
    expect(screen.getByText("Discount given")).toBeTruthy();
    expect(calls.some((c) => typeof c === "object" && c !== null && "compare" in c && c.compare === "prev")).toBe(true);
  });

  it("leaves out the delta and discount when the report has neither", async () => {
    const user = userEvent.setup();
    const wrap = withCollections((c) => {
      delete c.previous;
      c.discount_paise = 0 as never;
    });
    renderPortal("/analytics?tab=money", { as: PEOPLE.asha, wrap });
    await user.click(await screen.findByRole("button", { name: "Show income" }));
    await screen.findByText(/Collection rate/);
    expect(screen.queryByText(/vs previous period/)).toBeNull();
    expect(screen.queryByText("Discount given")).toBeNull();
  });

  it("splits weekly collections by payment method, and skips the split without the field", async () => {
    const user = userEvent.setup();
    const wrap = withCollections((c) => {
      c.by_week = [{ date: c.from, amount_paise: 300000, payments: 3, by_method: [{ method: "cash", amount_paise: 100000, payments: 1 }, { method: "upi", amount_paise: 200000, payments: 2 }] }] as never;
    });
    renderPortal("/analytics?tab=money", { as: PEOPLE.asha, wrap });
    await user.click(await screen.findByRole("button", { name: "Show income" }));
    const chart = await screen.findByRole("img", { name: /Collected per week by method/ });
    expect(chart.getAttribute("aria-label")).toMatch(/Cash ₹1k, UPI ₹2k/);
    expect(within(screen.getByRole("list", { name: "Payment methods" })).getAllByRole("listitem")).toHaveLength(2);
    cleanup();

    const bare = withCollections((c) => {
      c.by_week = [{ date: c.from, amount_paise: 300000, payments: 3, by_method: [] }] as never;
    });
    renderPortal("/analytics?tab=money", { as: PEOPLE.asha, wrap: bare });
    await screen.findByText(/Collection rate/);
    expect(screen.queryByRole("img", { name: /by method/ })).toBeNull();
  });

  it("draws collections as a line with dots, and keeps the split by method as bars", async () => {
    localStorage.setItem(SHOW_MONEY_KEY, "1");
    const wrap = withCollections((c) => {
      c.by_week = [
        { date: c.from, amount_paise: 300000, payments: 3, by_method: [{ method: "cash", amount_paise: 100000, payments: 1 }, { method: "upi", amount_paise: 200000, payments: 2 }] },
        { date: addDays(c.from, 7), amount_paise: 150000, payments: 2, by_method: [{ method: "cash", amount_paise: 150000, payments: 2 }] },
      ] as never;
    });
    renderPortal("/analytics?tab=money", { as: PEOPLE.asha, wrap });
    const line = await screen.findByRole("img", { name: /^Collected per week, / });
    await waitFor(() => {
      expect(line.querySelector(".an-collected-line .recharts-area-curve")).not.toBeNull();
    });
    expect(line.querySelectorAll(".recharts-area-dots .recharts-dot")).toHaveLength(2);
    expect(line.querySelector(".recharts-bar")).toBeNull();
    const split = screen.getByRole("img", { name: /Collected per week by method/ });
    expect(split.querySelectorAll(".recharts-bar").length).toBe(2);
    expect(split.querySelector(".recharts-area")).toBeNull();
  });

  it("shows one money series from the Income, Expenses or Net tile, kept in the URL", async () => {
    const user = userEvent.setup();
    localStorage.setItem(SHOW_MONEY_KEY, "1");
    const { router } = renderPortal("/analytics?tab=money", { as: PEOPLE.asha });
    const kpis = await screen.findByRole("list", { name: "Money totals for the range" });
    expect(within(kpis).queryByRole("button", { name: "Outstanding" })).toBeNull();
    const all = await screen.findByRole("img", { name: /^Income and expenses by period/ });
    expect(all.querySelector(".an-s-income")).not.toBeNull();
    expect(within(screen.getByRole("list", { name: "Series shown" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Income", "Expenses", "Net"]);

    // Keyboard: the tile's toggle is a real button.
    const expenses = within(kpis).getByRole("button", { name: "Expenses" });
    expect(expenses.getAttribute("aria-pressed")).toBe("false");
    expenses.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get("series")).toBe("expenses");
    });
    expect(new URLSearchParams(router.state.location.search).get("tab")).toBe("money");
    const only = await screen.findByRole("img", { name: /^Expenses by period/ });
    expect(only.querySelector(".an-s-income")).toBeNull();
    expect(only.querySelector(".an-s-net")).toBeNull();
    expect(only.querySelector(".an-s-expenses")).not.toBeNull();
    expect(within(screen.getByRole("list", { name: "Series shown" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Expenses"]);
    expect(screen.getByRole("heading", { name: "Expenses", level: 2 })).toBeTruthy();
    expect(within(kpis).getByRole("button", { name: "Expenses" }).getAttribute("aria-pressed")).toBe("true");
    const check = async () => (await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations;
    expect(await check()).toEqual([]);
    cleanup();

    // A reload keeps the choice; pressing the tile again, or Show all, brings every series back.
    const again = renderPortal("/analytics?tab=money&series=expenses", { as: PEOPLE.asha });
    await screen.findByRole("img", { name: /^Expenses by period/ });
    const tiles = screen.getByRole("list", { name: "Money totals for the range" });
    expect(within(tiles).getByRole("button", { name: "Expenses" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(within(tiles).getByRole("button", { name: "Expenses" }));
    await screen.findByRole("heading", { name: "Income vs expenses", level: 2 });
    expect(new URLSearchParams(again.router.state.location.search).get("series")).toBeNull();
    await user.click(within(tiles).getByRole("button", { name: "Income" }));
    await screen.findByRole("heading", { name: "Income", level: 2 });
    await user.click(screen.getByRole("button", { name: "Show all" }));
    await screen.findByRole("img", { name: /^Income and expenses by period/ });
    expect(new URLSearchParams(again.router.state.location.search).get("series")).toBeNull();
  }, 30_000);

  it("draws the net on its own, below zero for a period that spent more", async () => {
    localStorage.setItem(SHOW_MONEY_KEY, "1");
    const wrap = withReport((r) => {
      r.buckets = r.buckets.map((b, i) => ({ ...b, income_paise: i === 0 ? 100_000 : 20_000, expenses_paise: i === 0 ? 30_000 : 70_000 })) as never;
    });
    renderPortal("/analytics?tab=money&series=net", { as: PEOPLE.asha, wrap });
    const net = await screen.findByRole("img", { name: /^Net by period, / });
    const parts = (net.getAttribute("aria-label") ?? "").replace(/^Net by period, /, "").split(", ");
    expect(parts[0]).toMatch(/ ₹700$/);
    expect(parts.slice(1).every((p) => / −₹500$/.test(p))).toBe(true);
    expect(net.querySelector(".an-s-net")).not.toBeNull();
    expect(net.querySelector(".an-s-income")).toBeNull();
    expect(screen.getByRole("heading", { name: "Net", level: 2 })).toBeTruthy();
  });

  it("keeps the range in the URL: it is read on load and written when changed", async () => {
    const user = userEvent.setup();
    const asked: AnalyticsQuery[] = [];
    const wrap = (client: ApiClient): ApiClient => {
      const original = client.getAnalytics.bind(client);
      client.getAnalytics = (query, options) => {
        asked.push(query);
        return original(query, options);
      };
      return client;
    };
    const { router } = renderPortal("/analytics?range=12m", { as: PEOPLE.asha, wrap });
    await screen.findByRole("heading", { name: "Busy hours" });
    expect(screen.getByRole("button", { name: "12 months" }).getAttribute("aria-pressed")).toBe("true");
    expect(asked.at(-1)?.bucket).toBe("month");
    const twelve = asked.at(-1)?.from ?? "";

    await user.click(screen.getByRole("button", { name: "3 months" }));
    await waitFor(() => {
      expect(router.state.location.search).toBe("?range=3m");
    });
    await waitFor(() => {
      expect(asked.at(-1)?.bucket).toBe("week");
    });
    expect((asked.at(-1)?.from ?? "") > twelve).toBe(true);
    expect(screen.getByRole("button", { name: "3 months" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("asks for the last 1, 3 or 7 days by day, and the money cards follow", async () => {
    const user = userEvent.setup();
    const asked: AnalyticsQuery[] = [];
    const wrap = (client: ApiClient): ApiClient => {
      const original = client.getAnalytics.bind(client);
      client.getAnalytics = (query, options) => {
        asked.push(query);
        return original(query, options);
      };
      return client;
    };
    renderPortal("/analytics?range=7d&tab=money", { as: PEOPLE.asha, wrap });
    expect(await screen.findByRole("heading", { name: "Collections by day", level: 2 })).toBeTruthy();
    const week = asked.at(-1);
    expect(week?.bucket).toBe("day");
    expect(daysBetween(week?.from ?? "", week?.to ?? "")).toBe(7);

    await user.click(screen.getByRole("button", { name: "1 day" }));
    await waitFor(() => {
      expect(asked.at(-1)?.from).toBe(week?.to);
    });
    expect(asked.at(-1)?.to).toBe(week?.to);
    await user.click(screen.getByRole("button", { name: "1 month" }));
    await waitFor(() => {
      expect(daysBetween(asked.at(-1)?.from ?? "", asked.at(-1)?.to ?? "")).toBeGreaterThanOrEqual(28);
    });
    expect(asked.at(-1)?.bucket).toBe("day");
  });

  it("takes a custom start and end date, kept in the URL, and explains a range it can't use", async () => {
    const user = userEvent.setup();
    const asked: AnalyticsQuery[] = [];
    const wrap = (client: ApiClient): ApiClient => {
      const original = client.getAnalytics.bind(client);
      client.getAnalytics = (query, options) => {
        asked.push(query);
        return original(query, options);
      };
      return client;
    };
    const { router } = renderPortal("/analytics?range=6m", { as: PEOPLE.asha, wrap });
    await screen.findByRole("heading", { name: "Busy hours" });
    const sixMonths = asked.at(-1);
    await user.click(screen.getByRole("button", { name: "Custom" }));
    // Custom starts from the range on screen.
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get("from")).toBe(sixMonths?.from);
    });
    const to = sixMonths?.to ?? "";
    const start = addDays(to, -9);
    await pickDate(user, "Start date", start);
    await waitFor(() => {
      expect(asked.at(-1)?.from).toBe(start);
    });
    expect(asked.at(-1)).toMatchObject({ to, bucket: "day" });
    expect(new URLSearchParams(router.state.location.search).get("range")).toBe("custom");
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();

    renderPortal("/analytics?range=custom&from=2026-10-10&to=2026-10-01", { as: PEOPLE.asha, wrap });
    expect((await screen.findByRole("alert")).textContent).toMatch(/start date must be on or before the end date/);
    expect(asked.at(-1)?.bucket).toBe("month");
  });

  it("falls back to 6 months for a range the URL gets wrong", async () => {
    renderPortal("/analytics?range=99", { as: PEOPLE.asha });
    await screen.findByRole("heading", { name: "Busy hours" });
    expect(screen.getByRole("button", { name: "6 months" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("offers the Money tab to finance.view, keeps the range when switching, and the tab in the URL", async () => {
    const user = userEvent.setup();
    const { router } = renderPortal("/analytics?range=3m", { as: PEOPLE.asha });
    await user.click(await screen.findByRole("tab", { name: "Money" }));
    await screen.findByRole("heading", { name: "Income vs expenses", level: 2 });
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get("tab")).toBe("money");
    });
    expect(new URLSearchParams(router.state.location.search).get("range")).toBe("3m");
    for (const title of ["Billed vs collected", "Collections by week", "Collections by method", "Expenses by category", "Expense log"]) {
      expect(screen.getByRole("heading", { name: title, level: 2 })).toBeTruthy();
    }
  });

  it("hides the Money tab, and ignores ?tab=money, without finance.view", async () => {
    const user = userEvent.setup();
    renderPortal("/analytics?tab=money", { as: PEOPLE.dev, backend: doctorWithAnalytics() });
    // Dr Dev works at two clinics, so the portal asks which to open.
    await user.click(await screen.findByRole("button", { name: /Sunrise Dental/ }));
    await screen.findByRole("heading", { name: "Busy hours" });
    expect(screen.queryByRole("tab", { name: "Money" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Income vs expenses" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Show / })).toBeNull();
  });

  it("keeps every money tile and card hidden until the eye is pressed, and remembers it", async () => {
    const user = userEvent.setup();
    renderPortal("/analytics?tab=money", { as: PEOPLE.asha });
    const kpis = await screen.findByRole("list", { name: "Money totals for the range" });
    expect(within(kpis).getAllByText("₹•••••")).toHaveLength(4);
    expect(screen.getAllByText("Hidden. Press the eye to show the amounts.")).toHaveLength(9);
    expect(screen.queryByRole("table", { name: /Expenses in the last six weeks/ })).toBeNull();
    expect(localStorage.getItem(SHOW_MONEY_KEY)).toBeNull();

    await user.click(within(kpis).getByRole("button", { name: "Show income" }));
    expect(localStorage.getItem(SHOW_MONEY_KEY)).toBe("1");
    // One setting for every money widget: all four tiles and all six cards open together.
    await waitFor(() => {
      expect(within(kpis).queryByText("₹•••••")).toBeNull();
    });
    expect(within(kpis).getAllByText(/^₹[\d.]+(L|k)?$/).length).toBeGreaterThanOrEqual(3);
    await screen.findByRole("table", { name: /Expenses in the last six weeks/ });
    expect(screen.queryByText("Hidden. Press the eye to show the amounts.")).toBeNull();

    await user.click(within(kpis).getByRole("button", { name: "Hide income" }));
    expect(localStorage.getItem(SHOW_MONEY_KEY)).toBe("0");
    expect(within(kpis).getAllByText("₹•••••")).toHaveLength(4);
  });

  it("shows nothing but a retry when the report cannot load", async () => {
    const wrap = (client: ApiClient): ApiClient => {
      client.getAnalytics = () => Promise.resolve(failure({ status: 0, code: "network_error", message: "offline" }));
      return client;
    };
    renderPortal("/analytics", { as: PEOPLE.asha, wrap });
    expect(await screen.findByText("Couldn't load analytics")).toBeTruthy();
    expect(screen.getByRole("button", { name: /retry|try again/i })).toBeTruthy();
  });

  it("has no axe violations on either tab", async () => {
    const user = userEvent.setup();
    renderPortal("/analytics", { as: PEOPLE.asha });
    await screen.findByRole("heading", { name: "Busy hours" });
    const check = async () => (await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations;
    expect(await check()).toEqual([]);
    await user.click(screen.getByRole("tab", { name: "Money" }));
    await user.click(await screen.findByRole("button", { name: "Show income" }));
    await screen.findByRole("table", { name: /Expenses in the last six weeks/ });
    await screen.findByText(/Collection rate/);
    expect(await check()).toEqual([]);
  }, 60_000);
});
