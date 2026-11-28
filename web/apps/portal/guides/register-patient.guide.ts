import type { Guide } from "./guide.js";

export const guide: Guide = {
  id: "register-patient",
  title: "Register a new patient",
  role: "front-desk",
  as: "Farah Shaikh",
  summary: "The New patient form: name and mobile, date of birth, PIN code, health and allergies, then save.",
  order: 0,
  steps: [
    {
      title: "Open Patients",
      highlight: "css=a[href=\"/patients\"]",
      narration: "Open Patients from the menu.",
      actions: [{ click: "css=a[href=\"/patients\"]" }],
    },
    {
      title: "New patient",
      highlight: "role=button[name=\"New patient\"]",
      narration: "Tap New patient.",
      actions: [{ click: "role=button[name=\"New patient\"]" }],
    },
    {
      title: "Name and mobile",
      highlight: "role=textbox[name=\"Full name\"]",
      narration: "Type the patient's full name and mobile number. Families often share a number, and that is fine.",
      actions: [
        { fill: "role=textbox[name=\"Full name\"]", text: "Meera Patil" },
        { fill: "role=textbox[name=\"Mobile\"]", text: "9822012345" },
        { click: "role=radio[name=\"Female\"]" },
      ],
    },
    {
      title: "Date of birth",
      highlight: "role=textbox[name=\"Date of birth\"]",
      narration: "Type the date of birth as day, month, year. If they only know their age, choose Age only.",
      actions: [{ fill: "role=textbox[name=\"Date of birth\"]", text: "14/03/1988" }],
    },
    {
      title: "PIN code",
      highlight: "role=textbox[name=\"PIN code\"]",
      narration: "Type the PIN code. The city and state fill in by themselves. Then add the house and street.",
      actions: [{ fill: "role=textbox[name=\"PIN code\"]", text: "411001" }, { wait: 1200 }, { fill: "role=textbox[name=\"Address\"]", text: "21 Laxmi Road" }],
    },
    {
      title: "Health and allergies",
      highlight: "role=group[name=\"Any of these?\"]",
      narration: "Lower down is the case paper. Tap any condition they have, such as Diabetes, or None of these. Below it, write any drug allergies in their own words.",
      actions: [{ click: "role=button[name=\"Diabetes\"]" }, { fill: "role=textbox[name=\"Drug allergies\"]", text: "Penicillin" }],
    },
    {
      title: "Save",
      highlight: "role=button[name=\"Register patient\"]",
      narration: "The bar at the bottom stays in view. Tap Register patient. The clinic number is given when you save.",
      actions: [{ click: "role=button[name=\"Register patient\"]" }, { wait: 1200 }],
    },
    {
      title: "Or let them register by QR",
      narration: "Their file opens with the new clinic number. Patients can also register themselves by scanning the clinic QR. The QR self check-in guide shows how.",
    },
  ],
};
