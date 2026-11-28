import type { Guide } from "./guide.js";

export const guide: Guide = {
  id: "analytics-practice",
  title: "Read the Practice tab in Analytics",
  role: "owner",
  as: "Asha Kulkarni",
  summary: "Patients seen, procedures, chair use, busy hours and the patient mix, for any date range.",
  order: 2,
  steps: [
    {
      title: "Open Analytics",
      highlight: "css=a[href=\"/analytics\"]",
      narration: "Analytics is for the clinic owner. Open it from the menu. It opens on the Practice tab.",
      actions: [{ click: "css=a[href=\"/analytics\"]" }],
    },
    {
      title: "Pick the range",
      highlight: "role=group[name=\"Range\"]",
      narration: "First pick the dates: one day up to twelve months, or Custom. Every number below follows this range.",
    },
    {
      title: "The totals",
      highlight: "css=.an2-kpis",
      narration: "The top row gives the totals: patients seen, how many were new, procedures done, and how full your chairs were.",
    },
    {
      title: "New and returning",
      highlight: "css=.an2-cell:has(h2:text-is(\"New and returning patients\"))",
      narration: "This chart shows new and returning patients in each period. A healthy clinic keeps a steady share of returning patients.",
    },
    {
      title: "Procedures",
      highlight: "css=.an2-cell:has(h2:text-is(\"Procedures\"))",
      narration: "The Procedures ring shows what was done, by kind, with the money each kind brought in.",
    },
    {
      title: "Busy hours",
      highlight: "role=region[name=\"Busy hours\"]",
      narration: "Busy hours shows which days and hours are full. Darker squares are busier. Use it to plan staff and offers for the quiet slots.",
    },
    {
      title: "The patient mix",
      highlight: "css=.an2-cell:has(h2:text-is(\"Age\"))",
      narration: "Lower down, small rings show the mix: age, sex, kind of visit, chair time, booked or walk-in, and how new patients found you.",
    },
  ],
};
