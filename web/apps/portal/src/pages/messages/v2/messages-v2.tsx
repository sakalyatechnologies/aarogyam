import { useState } from "react";

import { useDocumentTitle } from "@aarogyam/app-kit";
import { PageHeader as DisplayHeader, Pills } from "@sakalya/ui";

import { Empty } from "../../../components/mk/index.js";
import { useClinic } from "../../../clinic.js";
import { ChatTab } from "./chat-tab.js";
import { InboxTab } from "./inbox-tab.js";
import { PatientsTab } from "./patients-tab.js";
import { usePatientThreads } from "./queries.js";
import { StatsTiles } from "./stats-tiles.js";
import "./messages-v2.css";

type Area = "patients" | "inbox" | "chat";

const SUBTITLE: Record<Area, string> = {
  patients: "Email and offers to your patients",
  inbox: "Patient conversations and booking requests",
  chat: "Channels and direct messages with your team",
};

/** Messages in the New look: messages and offers to patients, patients' WhatsApp conversations, and chat with the team. Each tab shows only what the role may do. */
export function MessagesV2() {
  const { session, can } = useClinic();
  useDocumentTitle("Messages", session.clinic.name);
  const patients = can("messages.send") || can("campaigns.manage");
  const bookings = can("appointments.read");
  const conversations = can("messages.send");
  const inbox = bookings || conversations;
  const chat = can("chat.use");
  // The Inbox label carries how many conversations wait for a reader.
  const threads = usePatientThreads(conversations);
  const waiting = threads.data?.unread_threads ?? 0;
  const areas = [
    ...(patients ? [{ value: "patients" as const, label: "Patients" }] : []),
    ...(inbox ? [{ value: "inbox" as const, label: waiting > 0 ? `Inbox (${String(waiting)})` : "Inbox" }] : []),
    ...(chat ? [{ value: "chat" as const, label: "Staff chat" }] : []),
  ];
  const [chosen, setChosen] = useState<Area>("patients");
  const area = areas.some((a) => a.value === chosen) ? chosen : areas[0]?.value;

  return (
    <div className="mk-panel ms-page">
      <DisplayHeader variant="display" title="Messages" subtitle={SUBTITLE[area ?? "patients"]} />
      {area === undefined ? (
        <Empty title="Messages aren't available to your role">Ask the owner if you need to write to patients or chat with the team.</Empty>
      ) : (
        <>
          {areas.length > 1 ? <Pills label="Messages area" options={areas} value={area} onValueChange={setChosen} /> : null}
          {area === "patients" ? (
            <>
              {can("messages.send") ? <StatsTiles /> : null}
              <PatientsTab />
            </>
          ) : area === "inbox" ? (
            <InboxTab threads={conversations} bookings={bookings} />
          ) : (
            <ChatTab />
          )}
        </>
      )}
    </div>
  );
}
