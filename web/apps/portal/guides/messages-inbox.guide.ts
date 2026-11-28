import type { Guide } from "./guide.js";

export const guide: Guide = {
  id: "messages-inbox",
  title: "Booking requests and staff chat",
  role: "front-desk",
  as: "Farah Shaikh",
  summary: "Answer online booking requests from the Inbox, and talk to your team in Staff chat.",
  order: 4,
  steps: [
    {
      title: "Open Messages",
      highlight: "css=a[href=\"/messages\"]",
      narration: "Open Messages from the menu. The number on the icon is how many staff chat messages you have not read.",
      actions: [{ click: "css=a[href=\"/messages\"]" }],
    },
    {
      title: "Inbox",
      highlight: "role=button[name=\"Inbox\"]",
      narration: "Messages has three parts: Patients, Inbox and Staff chat. Tap Inbox.",
      actions: [{ click: "role=button[name=\"Inbox\"]" }],
    },
    {
      title: "Booking requests",
      highlight: "role=group[name=\"Show\"]",
      narration: "When a patient books online, the request waits here until someone answers it. Tap All to see the ones already handled too.",
      actions: [{ click: "role=button[name=\"All\"]" }],
    },
    {
      title: "Answer on the calendar",
      highlight: "role=list[name=\"Inbox\"]",
      narration: "Each request shows the time and the doctor. For one that is waiting, tap Open calendar, then confirm or move the booking. If nobody answers for a while, the owner is told.",
      actions: [{ click: "role=button[name=\"Staff chat\"]" }],
    },
    {
      title: "Staff chat",
      highlight: "role=list[name=\"Conversations\"]",
      narration: "Staff chat is for your team only, never for patients. Each conversation shows how many messages you have not read. Tap one to open it.",
      actions: [{ click: "role=button[name=/^General/]" }],
    },
    {
      title: "Write to the team",
      highlight: "role=textbox[name=\"Message General\"]",
      narration: "Type your message and tap Send. You can attach a file too. To talk to one person, tap New chat.",
      actions: [{ fill: "role=textbox[name=\"Message General\"]", text: "The crown for SD-2 is back from the lab." }],
    },
  ],
};
