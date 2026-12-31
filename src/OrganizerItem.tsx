import { useEffect, useState } from "react";
import type { ApiResult, CommandRequest, CommandResponse, ItemView, RevisionSource, Role } from "../shared/types";
import { History } from "./History";

type SendCommand = (
  command: Omit<CommandRequest, "locator" | "requestId">,
) => Promise<ApiResult<CommandResponse>>;

interface OrganizerItemProps {
  item: ItemView;
  role: Role;
  wait?: { itemId: string; revisionId: string; setByRole: Role };
  busy: boolean;
  send: SendCommand;
}

function statusText(item: ItemView): string {
  if (item.status === "covered") return "Covered";
  if (item.status === "awaiting-save") return "Answer received · not saved";
  if (item.status === "declined") return "Declined";
  if (item.status === "withdrawn") return "Withdrawn · unfilled";
  return "Open";
}

export function OrganizerItem({ item, role, wait, busy, send }: OrganizerItemProps) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(item.label);
  const [text, setText] = useState(item.currentText);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) {
      setLabel(item.label);
      setText(item.currentText);
    }
    // Keep an in-progress edit when the other seat acts; a stale submit will explain what changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.label, item.currentText, editing]);

  const waitBlocked = !!wait;
  const saveBlocked =
    busy ||
    waitBlocked ||
    item.status !== "awaiting-save" ||
    item.pendingStep !== null ||
    !item.currentResponse;
  const atVersionLimit = item.history.length >= 8;
  const currentRevision = item.history.find((revision) => revision.revisionId === item.currentRevisionId);
  const currentCorrection = currentRevision?.responses
    .filter((response) => response.kind === "correction")
    .slice(-1)[0];
  const deferredHere = item.deferred?.revisionId === item.currentRevisionId;
  const actionLabel =
    item.status === "declined" || (currentCorrection && item.status === "open")
      ? "Offer a different shift"
      : item.status === "withdrawn"
        ? "Re-ask this shift"
        : "Change this shift";

  async function saveCovered() {
    if (!item.currentResponse) return;
    setLocalError(null);
    const result = await send({
      type: "save",
      role,
      itemId: item.id,
      revisionId: item.currentRevisionId,
      responseId: item.currentResponse.id,
    });
    if (!result.ok) setLocalError(result.error.message);
  }

  async function submitEdit(event: React.FormEvent) {
    event.preventDefault();
    setLocalError(null);
    const source: RevisionSource =
      item.currentSource === "speech" || item.currentSource === "edited_speech"
        ? "edited_speech"
        : item.currentSource === "practice"
          ? "practice"
          : "typed";
    const result = await send({
      type: "edit",
      role,
      itemId: item.id,
      revisionId: item.currentRevisionId,
      label,
      text,
      source,
    });
    if (result.ok) {
      setEditing(false);
    } else {
      setLocalError(result.error.message);
    }
  }

  return (
    <article className="shift-row" aria-labelledby={`org-${item.id}-label`}>
      <div className="shift-margin" aria-hidden="true">
        <span className="open-mark" />
        <span>Request {item.currentRevisionNumber}</span>
      </div>
      <div className="shift-main">
        <div className="shift-heading">
          <h3 id={`org-${item.id}-label`}>{item.label}</h3>
          <span className={`status-pill status-${item.status}`}>{statusText(item)}</span>
        </div>
        <p className="question">{item.currentText}</p>
        {item.deferred && !waitBlocked ? (
          <p className="state-note">
            {deferredHere
              ? "They chose to answer later. You can continue with the other shift; this answer will still belong to this wording."
              : `They had chosen to answer later for request ${item.deferred.revisionNumber}. That choice stays with the earlier wording, not request ${item.currentRevisionNumber}.`}
          </p>
        ) : null}
        {waitBlocked ? (
          <p className="wait-note" role="status">
            The volunteer asked the room to wait. Continue when they release it.
          </p>
        ) : null}
        {item.currentResponse?.kind === "current_yes" ? (
          <div className="answer-receipt">
            <p>
              <strong>Yes for request {item.currentResponse.revisionNumber}.</strong>{" "}
              {item.status === "covered"
                ? "Saved on the shared roster."
                : "It is not saved as covered yet."}
            </p>
            {item.pendingStep === "review-change" ? (
              <p className="state-note">The volunteer still needs to review the changed wording.</p>
            ) : null}
            {item.status === "awaiting-save" ? (
              <button
                type="button"
                className="button button-primary"
                disabled={saveBlocked}
                onClick={saveCovered}
              >
                Save as covered
              </button>
            ) : null}
          </div>
        ) : null}
        {item.currentResponse?.kind === "decline" ? (
          <div className="answer-receipt">
            <p>
              <strong>Can’t cover request {item.currentResponse.revisionNumber}.</strong> This shift is still unfilled.
            </p>
            {item.currentResponse.message ? <p>{item.currentResponse.message}</p> : null}
          </div>
        ) : null}
        {item.status === "withdrawn" && item.withdrawn ? (
          <div className="answer-receipt">
            <p>
              <strong>Withdrawn for request {item.withdrawn.revisionNumber}.</strong> This shift is unfilled. A previous save, if any, is now marked past.
            </p>
          </div>
        ) : null}
        {currentCorrection && !item.currentResponse && item.status === "open" ? (
          <div className="answer-receipt correction-receipt">
            <p>
              <strong>Correction received for request {currentCorrection.revisionNumber}.</strong> The shift is still open and has no current yes.
            </p>
            <p>{currentCorrection.message}</p>
          </div>
        ) : null}
        {item.status === "open" && !item.currentResponse && !waitBlocked && !currentCorrection ? (
          <p className="state-note">
            {item.pendingStep === "review-change"
              ? "The volunteer is reviewing the changed wording."
              : "Waiting for the volunteer’s reply. They can answer now or later."}
          </p>
        ) : null}
        {localError ? (
          <p className="form-error" role="alert">
            {localError}
          </p>
        ) : null}
        {editing ? (
          <form className="edit-form" onSubmit={submitEdit}>
            <h4>{item.status === "withdrawn" ? "Re-ask this shift" : "Change this shift"}</h4>
            <p className="quiet">
              Saving this creates request {item.currentRevisionNumber + 1}. Any earlier yes stays with its own wording and will not count here.
            </p>
            <label className="field-label" htmlFor={`edit-label-${item.id}`}>
              Shift name
            </label>
            <input
              id={`edit-label-${item.id}`}
              className="text-input"
              maxLength={48}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              required
            />
            <label className="field-label" htmlFor={`edit-text-${item.id}`}>
              Question to the volunteer
            </label>
            <textarea
              id={`edit-text-${item.id}`}
              className="text-input"
              rows={3}
              maxLength={240}
              value={text}
              onChange={(event) => setText(event.target.value)}
              required
            />
            <div className="button-row">
              <button type="submit" className="button button-primary" disabled={busy || waitBlocked}>
                Share changed question
              </button>
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setLocalError(null);
                  setLabel(item.label);
                  setText(item.currentText);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : atVersionLimit ? (
          <p className="state-note">
            This shift has reached its limit of eight versions. End this exercise below to start over with a fresh record.
          </p>
        ) : (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => {
              setLocalError(null);
              setLabel(item.label);
              setText(item.currentText);
              setEditing(true);
            }}
          >
            {actionLabel}
          </button>
        )}
        <History item={item} role={role} busy={busy} />
      </div>
    </article>
  );
}
