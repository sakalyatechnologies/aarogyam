import { describe, expect, it } from "vitest";

import { formatBytes, formatDateTime, formatMs, formatNumber, formatPercent, formatRelative, formatRupees, formatTime, tidyNameCase } from "./index.js";

describe("format", () => {
  it("groups digits the Indian way and shows rupees from paise", () => {
    expect(formatNumber(1234567)).toBe("12,34,567");
    expect(formatRupees(2_850_000)).toBe("₹28,500");
    expect(formatRupees(2_850_050)).toBe("₹28,500.50");
  });

  it("formats rates, sizes and latencies for the health dashboard", () => {
    expect(formatPercent(0.9982, 2)).toBe("99.82%");
    expect(formatBytes(2_791_728_742)).toBe("2.6 GB");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatMs(38.4)).toBe("38 ms");
    expect(formatMs(1840)).toBe("1.84 s");
  });

  it("measures relative time from a given now and shows clinic-local times", () => {
    const now = "2026-10-03T05:30:00Z";
    expect(formatRelative("2026-10-03T05:25:00Z", now)).toBe("5 min ago");
    expect(formatRelative("2026-10-03T02:30:00Z", now)).toBe("3 hr ago");
    expect(formatRelative(now, now)).toBe("just now");
    expect(formatTime(now, "Asia/Kolkata")).toBe("11:00 am");
    expect(formatTime("2026-10-03T10:15:00Z", "Asia/Kolkata")).toBe("3:45 pm");
    expect(formatDateTime(now, "Asia/Kolkata")).toBe("3 Oct 2026, 11:00 am");
  });
});

describe("tidyNameCase", () => {
  it("title-cases a name typed in one case", () => {
    expect(tidyNameCase("ram kumar")).toBe("Ram Kumar");
    expect(tidyNameCase("SUNITA DESHPANDE")).toBe("Sunita Deshpande");
    expect(tidyNameCase("anne-marie o'neil")).toBe("Anne-Marie O'Neil");
  });

  it("keeps a name the person spelled in mixed case, and names without case", () => {
    expect(tidyNameCase("McDonald")).toBe("McDonald");
    expect(tidyNameCase("Priya de Souza")).toBe("Priya de Souza");
    expect(tidyNameCase("राम कुमार")).toBe("राम कुमार");
    expect(tidyNameCase("")).toBe("");
  });
});
