/**
 * Chairside "Topics" visual guide launcher (lazy-loaded): lets a doctor explain Aligners, Braces
 * (with animated StraighterTeeth arch), Implants, Bridges, Veneers, Scaling or Wisdom teeth
 * directly in Present mode, even before anything is charted on the patient.
 */
import { useState } from "react";

import { ALL_TOPICS, TopicGuide } from "@aarogyam/app-kit/present/topics";

export function TopicsPanel({ onClose }: { onClose: () => void }) {
  const [selected, setSelected] = useState<string>(ALL_TOPICS[0]?.key ?? "aligners");
  const current = ALL_TOPICS.find((t) => t.key === selected) ?? ALL_TOPICS[0];
  return (
    <div className="ps-topics-sheet" role="dialog" aria-modal="true" aria-label="Treatment visual guides">
      <div className="ps-topics-card">
        <div className="ps-topics-head">
          <h2>{current?.data.title ?? "Treatment guides"}</h2>
          <button type="button" className="ps-opt-close" onClick={onClose}>Close</button>
        </div>
        <div className="ps-topics-pills" role="tablist" aria-label="Topics">
          {ALL_TOPICS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              className="pm-chip"
              aria-selected={selected === t.key}
              onClick={() => { setSelected(t.key); }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <TopicGuide topicKey={selected} />
      </div>
    </div>
  );
}
