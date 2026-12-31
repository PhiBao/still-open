import { useEffect, useRef, useState } from "react";
import type { ApiResult, CommandRequest, CommandResponse, ItemView, Role } from "../shared/types";
import { clearDraft, readDraft, writeDraft } from "./drafts";
import { History } from "./History";

type SendCommand = (
  command: Omit<CommandRequest, "locator" | "requestId">,
) => Promise<ApiResult<CommandResponse>>;

interface VolunteerItemProps {
  item: ItemView;
  locator: string;
  expiresAt: number;
  role: Role;
  wait?: { itemId: string; revisionId: string; setByRole: Role };
  busy: boolean;
  send: SendCommand;
}

function acknowledgementKey(locator: string, itemId: string): string {
  return `still-open:ack:${locator}:${itemId}`;
}

function readAcknowledgement(locator: string, itemId: string): string | null {
  try {
    return window.sessionStorage.getItem(acknowledgementKey(locator, itemId));
  } catch {
    return null;
  }
}

function writeAcknowledgement(locator: string, itemId: string, revisionId: string | null): void {
  try {
    if (revisionId) window.sessionStorage.setItem(acknowledgementKey(locator, itemId), revisionId);
    else window.sessionStorage.removeItem(acknowledgementKey(locator, itemId));
  } catch {
    // The gate still works for the current mounted component without session storage.
  }
}

export function VolunteerItem({ item, locator, expiresAt, role, wait, busy, send }: VolunteerItemProps) {
  const scope = { locator, itemId: item.id, revisionId: item.currentRevisionId, expiresAt };
  const [note, setNote] = useState("");
  const [keepDraft, setKeepDraft] = useState(false);
  const [draftStatus, setDraftStatus] = useState<string | null>(null);
  const initialPreviousRevision = item.history.length > 1 ? item.history[item.history.length - 2] : undefined;
  const [acknowledgedRevisionId, setAcknowledgedRevisionId] = useState<string | null>(() => {
    if (readAcknowledgement(locator, item.id) === item.currentRevisionId) return item.currentRevisionId;
    if (
      item.history.length > 1 &&
      !item.currentResponse &&
      (item.pendingStep === "await-reply" || item.pendingStep === "review-change")
    ) {
      return null;
    }
    return item.currentRevisionId;
  });
  const [pendingYesChoice, setPendingYesChoice] = useState(false);
  const [earlierDraftNotice, setEarlierDraftNotice] = useState<string | null>(() => {
    if (!initialPreviousRevision) return null;
    const oldDraft = readDraft({
      locator,
      itemId: item.id,
      revisionId: initialPreviousRevision.revisionId,
      expiresAt,
    });
    return oldDraft
      ? `Your earlier draft stayed on this device with request ${initialPreviousRevision.revisionNumber}. It was not sent.`
      : null;
  });
  const previousRevisionRef = useRef(item.currentRevisionId);

  // A changed revision disarms all answer controls until the volunteer deliberately
  // acknowledges the new label and wording. The old draft stays under its old key.
  useEffect(() => {
    const previous = previousRevisionRef.current;
    if (previous === item.currentRevisionId) return;
    const previousRevision = item.history.find((revision) => revision.revisionId === previous);
    const oldDraft = readDraft({ locator, itemId: item.id, revisionId: previous, expiresAt });
    previousRevisionRef.current = item.currentRevisionId;
    writeAcknowledgement(locator, item.id, null);
    setAcknowledgedRevisionId(null);
    setPendingYesChoice(false);
    setEarlierDraftNotice(
      oldDraft
        ? `Your earlier draft stayed on this device with request ${previousRevision?.revisionNumber ?? "earlier"}. It was not sent.`
        : null,
    );
  }, [item.currentRevisionId, item.history, item.id, locator, expiresAt]);

  useEffect(() => {
    const saved = readDraft(scope);
    setNote(saved);
    setKeepDraft(!!saved);
    setDraftStatus(null);
    // The scope is deliberately keyed to the exact revision; drafts never migrate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locator, item.id, item.currentRevisionId, expiresAt]);

  function updateNote(value: string) {
    setNote(value);
    if (keepDraft) {
      const saved = writeDraft(scope, value);
      if (!saved) {
        setKeepDraft(false);
        setDraftStatus("This browser could not keep the draft. Your text stays here until you leave or send it.");
      }
    }
  }

  function toggleKeepDraft(checked: boolean) {
    if (!checked) {
      setKeepDraft(false);
      clearDraft(scope);
      setDraftStatus("Draft removed from this device.");
      return;
    }
    const saved = writeDraft(scope, note);
    if (saved) {
      setKeepDraft(true);
      setDraftStatus("Kept on this device only. The organizer cannot see it. It clears when this exercise expires or you remove it.");
    } else {
      setDraftStatus("This browser cannot keep drafts. Your text stays here until you leave or send it.");
    }
  }

  async function sendCurrentYes() {
    if (acknowledgedRevisionId !== item.currentRevisionId) return;
    const isReview = item.pendingStep === "review-change";
    const result = await send(
      isReview
        ? {
            type: "review",
            role,
            itemId: item.id,
            revisionId: item.currentRevisionId,
            choice: "current_yes",
          }
        : {
            type: "reply",
            role,
            itemId: item.id,
            revisionId: item.currentRevisionId,
            kind: "current_yes",
          },
    );
    if (result.ok) {
      clearDraft(scope);
      setNote("");
      setKeepDraft(false);
      setDraftStatus(null);
      setPendingYesChoice(false);
    }
  }

  async function sendCorrection() {
    if (acknowledgedRevisionId !== item.currentRevisionId || !note.trim()) return;
    const result = await send({
      type: "reply",
      role,
      itemId: item.id,
      revisionId: item.currentRevisionId,
      kind: "correction",
      message: note.trim(),
    });
    if (result.ok) {
      clearDraft(scope);
      setNote("");
      setKeepDraft(false);
      setDraftStatus(null);
      setPendingYesChoice(false);
    }
  }

  async function decline() {
    if (acknowledgedRevisionId !== item.currentRevisionId) return;
    const isReview = item.pendingStep === "review-change";
    const result = await send(
      isReview
        ? {
            type: "review",
            role,
            itemId: item.id,
            revisionId: item.currentRevisionId,
            choice: "decline",
            ...(note.trim() ? { message: note.trim() } : {}),
          }
        : {
            type: "reply",
            role,
            itemId: item.id,
            revisionId: item.currentRevisionId,
            kind: "decline",
            ...(note.trim() ? { message: note.trim() } : {}),
          },
    );
    if (result.ok) {
      clearDraft(scope);
      setNote("");
      setKeepDraft(false);
      setDraftStatus(null);
      setPendingYesChoice(false);
    }
  }

  function chooseYes() {
    if (acknowledgedRevisionId !== item.currentRevisionId) return;
    if (note.trim()) {
      setPendingYesChoice(true);
      return;
    }
    void sendCurrentYes();
  }

  async function defer() {
    await send({
      type: "defer",
      role,
      itemId: item.id,
      revisionId: item.currentRevisionId,
    });
  }

  async function waitOrRelease(active: boolean) {
    await send(
      active
        ? {
            type: "releaseWait",
            role,
            itemId: item.id,
            revisionId: item.currentRevisionId,
          }
        : {
            type: "wait",
            role,
            itemId: item.id,
            revisionId: item.currentRevisionId,
          },
    );
  }

  async function withdraw() {
    await send({ type: "withdraw", role, itemId: item.id });
  }

  const waitingHere = isWaitForItem(wait, item);
  const waitingElsewhere = !!wait && !waitingHere;
  const deferredHere = item.deferred?.revisionId === item.currentRevisionId;
  const currentRevision = item.history.find((revision) => revision.revisionId === item.currentRevisionId);
  const currentCorrection = currentRevision?.responses
    .filter((response) => response.kind === "correction")
    .slice(-1)[0];
  const baseCanRespond =
    !item.currentResponse &&
    (item.pendingStep === "await-reply" || item.pendingStep === "review-change");
  const needsChangeReview = baseCanRespond && acknowledgedRevisionId !== item.currentRevisionId;
  const canRespond = baseCanRespond && acknowledgedRevisionId === item.currentRevisionId;
  const review = item.pendingStep === "review-change";
  const previousRevision = item.history.length > 1 ? item.history[item.history.length - 2] : undefined;

  return (
    <article className="shift-row" aria-labelledby={`vol-${item.id}-label`}>
      <div className="shift-margin">
        <span className="open-mark" aria-hidden="true" />
        <span className="request-number">Request {item.currentRevisionNumber}</span>
      </div>
      <div className="shift-main">
        <div className="shift-heading">
          <h3 id={`vol-${item.id}-label`}>{item.label}</h3>
          <span className={`status-pill status-${item.status}`}>
            {item.status === "covered"
              ? "Saved"
              : item.status === "awaiting-save"
                ? "Yes received · not saved"
                : item.status === "declined"
                  ? "You can’t cover this"
                  : item.status === "withdrawn"
                    ? "Withdrawn · unfilled"
                    : "Open"}
          </span>
        </div>
        <p className="question">{item.currentText}</p>
        {waitingHere ? (
          <div className="wait-panel" role="status">
            <p>
              <strong>The room is waiting for you.</strong> You can answer above, or let the organizer continue. Asking to wait does not send a reply.
            </p>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => void waitOrRelease(true)}
            >
              Let the organizer continue
            </button>
          </div>
        ) : null}
        {item.deferred ? (
          <p className="state-note">
            {deferredHere
              ? `You chose to answer later. Your answer is still yours to send when you are ready.${waitingHere ? " The room is still waiting until you release it." : ""}`
              : `You had chosen to answer later for request ${item.deferred.revisionNumber}. That choice stays with the earlier wording; it does not cover request ${item.currentRevisionNumber}.`}
          </p>
        ) : null}
        {needsChangeReview ? (
          <section className="change-review" role="alert" aria-live="assertive" aria-labelledby={`change-${item.id}`}>
            <h4 id={`change-${item.id}`}>This question changed before you answered.</h4>
            <p>
              Your earlier reply and draft belong to their own request. Read the changed label and wording below before choosing again.
            </p>
            {earlierDraftNotice ? <p className="state-note">{earlierDraftNotice}</p> : null}
            <div className="change-pair">
              {previousRevision ? (
                <div className="change-version change-old">
                  <span className="revision-role">Earlier · request {previousRevision.revisionNumber}</span>
                  <strong>{previousRevision.label}</strong>
                  <p>{previousRevision.text}</p>
                </div>
              ) : null}
              <div className="change-version change-new">
                <span className="revision-role">Current · request {item.currentRevisionNumber}</span>
                <strong>{item.label}</strong>
                <p>{item.currentText}</p>
              </div>
            </div>
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                writeAcknowledgement(locator, item.id, item.currentRevisionId);
                setAcknowledgedRevisionId(item.currentRevisionId);
              }}
            >
              I’ve read request {item.currentRevisionNumber} — continue
            </button>
          </section>
        ) : null}
        {item.currentResponse?.kind === "current_yes" ? (
          <div className="answer-receipt">
            <p>
              <strong>You said yes to request {item.currentResponse.revisionNumber}.</strong>{" "}
              {item.currentPlacement ? (
                <>The organizer saved this assignment.</>
              ) : (
                <>The organizer has not saved it yet.</>
              )}
            </p>
            {item.currentResponse.message ? <p>{item.currentResponse.message}</p> : null}
            <button type="button" className="button button-secondary" disabled={busy} onClick={withdraw}>
              Withdraw my yes
            </button>
          </div>
        ) : null}
        {item.currentResponse?.kind === "decline" ? (
          <div className="answer-receipt">
            <p>
              <strong>You said you can’t cover request {item.currentResponse.revisionNumber}.</strong>{" "}
              The organizer can change the shift or leave it unfilled.
            </p>
            {item.currentResponse.message ? <p>{item.currentResponse.message}</p> : null}
          </div>
        ) : null}
        {item.status === "withdrawn" && item.withdrawn ? (
          <div className="answer-receipt">
            <p>
              <strong>You withdrew your yes for request {item.withdrawn.revisionNumber}.</strong> This shift is unfilled.
              The organizer can re-ask it as a fresh request.
            </p>
          </div>
        ) : null}
        {currentCorrection && !item.currentResponse && item.status === "open" ? (
          <div className="answer-receipt correction-receipt">
            <p>
              <strong>Correction sent for request {currentCorrection.revisionNumber}.</strong> The shift is still open.
            </p>
            <p>{currentCorrection.message}</p>
          </div>
        ) : null}
        {canRespond ? (
          <div className="reply-panel">
            {review ? (
              <p className="state-note">
                Your earlier reply is saved under its own request. Please answer the current wording separately.
              </p>
            ) : null}
            <label className="field-label" htmlFor={`note-${item.id}`}>
              Add a note or correction{" "}
              <span className="quiet">(optional; a note is not sent with a plain Yes)</span>
            </label>
            <textarea
              id={`note-${item.id}`}
              className="text-input"
              rows={2}
              maxLength={320}
              value={note}
              onChange={(event) => updateNote(event.target.value)}
              placeholder={review ? "For example: Saturday doesn’t work, but Sunday does." : "Only you can see this until you send it."}
            />
            <div className="draft-control">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={keepDraft}
                  onChange={(event) => toggleKeepDraft(event.target.checked)}
                />
                Keep this draft on this device
              </label>
              {draftStatus ? <p className="quiet" role="status">{draftStatus}</p> : null}
            </div>
            {pendingYesChoice ? (
              <div className="yes-choice" role="group" aria-labelledby={`yes-choice-${item.id}`}>
                <h4 id={`yes-choice-${item.id}`}>Your note has not been sent.</h4>
                <p>
                  A plain Yes covers the whole shift and would leave your note behind. Choose what you want to do.
                </p>
                <blockquote>{note.trim()}</blockquote>
                <div className="button-row">
                  <button type="button" className="button button-primary" disabled={busy} onClick={() => void sendCorrection()}>
                    Send correction and leave open
                  </button>
                  <button type="button" className="button button-secondary" disabled={busy} onClick={() => void sendCurrentYes()}>
                    Set note aside and say Yes to the whole shift
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => setPendingYesChoice(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="button-row">
                <button type="button" className="button button-primary" disabled={busy} onClick={chooseYes}>
                  Yes, I can cover this
                </button>
                <button type="button" className="button button-secondary" disabled={busy} onClick={() => void decline()}>
                  I can’t cover this
                </button>
              </div>
            )}
            {!review ? (
              <div className="button-row button-row-quiet">
                <button type="button" className="text-button" disabled={busy} onClick={defer}>
                  I’ll answer later
                </button>
                {!waitingHere ? (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => void waitOrRelease(false)}
                  >
                    Please wait while I answer
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {waitingElsewhere ? (
          <p className="quiet">The room is waiting for your answer on another shift.</p>
        ) : null}
        <History
          item={item}
          role={role}
          busy={busy || acknowledgedRevisionId !== item.currentRevisionId}
          onHistoricalYes={async (revisionId) => {
            await send({
              type: "reply",
              role,
              itemId: item.id,
              revisionId,
              kind: "historical_yes",
            });
          }}
        />
      </div>
    </article>
  );
}

function isWaitForItem(
  wait: { itemId: string; revisionId: string } | undefined,
  item: ItemView,
): boolean {
  return !!wait && wait.itemId === item.id && wait.revisionId === item.currentRevisionId;
}
