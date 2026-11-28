import type { Guide } from "./guide.js";

export const guide: Guide = {
  id: "doctor-tooth-chart",
  title: "Open a visit, chart a tooth and note what you found",
  role: "doctor",
  as: "Dr Dev Rao",
  summary: "Start the visit from Today, write a note on a tooth, and plan its treatment.",
  order: 2,
  steps: [
    {
      title: "Open the visit from Today",
      highlight: "role=button[name=\"Start next visit\"]",
      narration: "Today shows who is waiting. Tap Start next visit to bring in the next patient and open their visit.",
      actions: [{ click: "role=button[name=\"Start next visit\"]" }],
    },
    {
      title: "The dental chart",
      highlight: "css=[data-tooth=\"36\"]",
      narration: "The visit is open and the timer is running. The dental chart shows every tooth. Teeth with treatment planned or done are marked.",
    },
    {
      title: "Tap a tooth",
      highlight: "css=[data-tooth=\"36\"]",
      narration: "Tap the tooth you are looking at. Its panel opens below the chart.",
      actions: [{ click: "css=[data-tooth=\"36\"]" }],
    },
    {
      title: "Write a note",
      highlight: "role=region[name=\"Notes for tooth 36\"]",
      narration: "The note comes first. Type what you found, or tap the microphone and speak. It saves by itself, so there is no Save button.",
      actions: [{ fill: "role=region[name=\"Notes for tooth 36\"] >> role=textbox", text: "Deep caries distal, sensitive to cold" }, { wait: 1500 }],
    },
    {
      title: "Mark its health",
      highlight: "role=group[name=\"Health\"]",
      narration: "Your note is saved, with the date and your name. Now mark the tooth: Healthy, Watch, or Needs treatment.",
      actions: [{ click: "role=button[name=\"Needs treatment\"]" }],
    },
    {
      title: "Add a treatment",
      highlight: "role=button[name=\"Add treatment\"]",
      narration: "To plan work on this tooth, tap Add treatment.",
      actions: [{ click: "role=button[name=\"Add treatment\"]" }],
    },
    {
      title: "Choose it",
      highlight: "role=group[name=\"Treatment\"]",
      narration: "Tap the treatment, such as Root canal. It starts as Planned. Then tap Save treatment.",
      actions: [{ click: "role=group[name=\"Treatment\"] >> role=button[name=\"Root canal\"]" }, { click: "role=button[name=\"Save treatment\"]" }, { wait: 800 }],
    },
    {
      title: "The tooth's history",
      highlight: "role=list[name=\"History of tooth 36\"]",
      narration: "The treatment is now in the tooth's history and the patient's plan. Tap its status later to mark it in progress or done.",
    },
  ],
};
