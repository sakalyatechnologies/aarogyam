import type { Guide } from "./guide.js";

export const guide: Guide = {
  id: "lab-work",
  title: "Send work to a lab and track it",
  role: "doctor",
  as: "Dr Dev Rao",
  summary: "From the patient's Lab work tab: send a crown to the lab, then follow the case until it is fitted.",
  order: 4,
  steps: [
    {
      title: "Open the patient",
      highlight: "css=a[href=\"/patients\"]",
      narration: "Open Patients from the menu, and tap the patient's name.",
      actions: [{ click: "css=a[href=\"/patients\"]" }, { click: "text=Rajesh Kale" }],
    },
    {
      title: "Records",
      highlight: "role=tab[name=\"Records\"]",
      narration: "On the patient's page, tap Records.",
      actions: [{ click: "role=tab[name=\"Records\"]" }],
    },
    {
      title: "Lab work",
      highlight: "role=tab[name=\"Lab work\"]",
      narration: "Then tap Lab work. It lists every case sent for this patient.",
      actions: [{ click: "role=tab[name=\"Lab work\"]" }],
    },
    {
      title: "Send to lab",
      highlight: "role=button[name=\"Send to lab\"]",
      narration: "Each case shows the lab, the due date and how far it has got. To send new work, tap Send to lab.",
      actions: [{ click: "role=button[name=\"Send to lab\"]" }],
    },
    {
      title: "What to make",
      highlight: "role=dialog",
      narration: "The patient is already filled in. Choose the lab and the work, and type the teeth and shade. The due date is set for you; tap it to change it.",
      actions: [
        { fill: "role=dialog >> role=textbox[name=\"Teeth\"]", text: "36" },
        { fill: "role=dialog >> role=textbox[name=\"Shade\"]", text: "A2" },
      ],
    },
    {
      title: "Send",
      highlight: "role=dialog >> role=button[name=\"Send to lab\"]",
      narration: "Tap Send to lab. The order gets its own number.",
      actions: [{ click: "role=dialog >> role=button[name=\"Send to lab\"]" }, { wait: 800 }],
    },
    {
      title: "Track the case",
      highlight: "role=link[name=\"LAB-10\"]",
      narration: "The new case is at the top of the list. To follow a case, tap its number.",
      actions: [{ click: "role=link[name=\"LAB-10\"]" }, { wait: 800 }],
    },
    {
      title: "Move it along",
      highlight: "role=dialog",
      narration: "This opens the case on the Lab work page. Tap the next stage as the work comes back, such as Delivered once it is fitted. You can also remind the lab, or call them and log it.",
    },
  ],
};
