import type { ItemView, Role } from "../shared/types";
import { responseLabel, sourceLabel } from "./format";

interface HistoryProps {
  item: ItemView;
  role: Role;
  busy: boolean;
  onHistoricalYes?: (revisionId: string) => void;
}

export function History({ item, role, busy, onHistoricalYes }: HistoryProps) {
  return (
    <section className="revision-history" aria-label={`History for ${item.label}`}>
      <h3>What was asked</h3>
      <ol className="revision-list">
        {item.history.map((revision) => {
          const isCurrent = revision.revisionId === item.currentRevisionId;
          const hasHistorical = revision.responses.some((response) => response.kind === "historical_yes");
          return (
            <li
              key={revision.revisionId}
              className={`revision ${isCurrent ? "is-current" : "is-earlier"}`}
            >
              <div className="revision-heading">
                <span className="revision-role">{isCurrent ? "Current" : "Earlier"}</span>
                <span>Request {revision.revisionNumber}</span>
                <span className="revision-label">{revision.label}</span>
                <span className="revision-source">{sourceLabel(revision.source)}</span>
              </div>
              <p className="revision-text">{revision.text}</p>
              {revision.responses.length === 0 && revision.placements.length === 0 ? (
                <p className="quiet">No reply recorded for this wording.</p>
              ) : null}
              {revision.responses.map((response) => (
                <div className="reply-record" key={response.id}>
                  <strong>{responseLabel(response.kind)}</strong>
                  <span>
                    {" "}
                    · for request {response.revisionNumber}
                  </span>
                  {response.message ? <p>{response.message}</p> : null}
                </div>
              ))}
              {revision.placements.map((placement) => (
                <div
                  className={`placement-record ${revision.withdrawnAt ? "is-past" : ""}`}
                  key={placement.id}
                >
                  <strong>{revision.withdrawnAt ? "Past save" : "Saved by the organizer"}</strong>
                  <span>
                    {" "}
                    · request {placement.revisionNumber}
                    {revision.withdrawnAt ? " · later withdrawn" : ""}
                  </span>
                </div>
              ))}
              {revision.withdrawnAt ? (
                <div className="withdrawal-record">
                  <strong>Withdrawn by the volunteer</strong>
                  <span> · request {revision.revisionNumber} left unfilled</span>
                </div>
              ) : null}
              {!isCurrent && role === "volunteer" && onHistoricalYes && revision.responses.length === 0 && !hasHistorical ? (
                <div className="earlier-action">
                  <p className="quiet">
                    Your answer to this earlier wording will stay under request {revision.revisionNumber}. It will not cover the current request.
                  </p>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() => onHistoricalYes(revision.revisionId)}
                  >
                    Send my earlier yes for request {revision.revisionNumber} only
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
