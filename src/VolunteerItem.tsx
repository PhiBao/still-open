import { useEffect, useState } from "react";
import type { ApiResult, CommandRequest, CommandResponse, ItemView, Role } from "../shared/types";
import { clearDraft, readDraft, writeDraft } from "./drafts";
import { History } from "./History";

type SendCommand = (
  command: Omit<CommandRequest, "locator" | "requestId">,
) => Promise<ApiResult<CommandResponse>>;

interface VolunteerItemProps {
  item: ItemView;
  locator: string;
  role: Role;
  wait?: { itemId: string; revisionId: string; setByRole: Role };
  busy: boolean;
  send: SendCommand;
}

export function VolunteerItem({ item, locator, role, wait, busy, send }: VolunteerItemProps) {
  const scope = { locator, itemId: item.id, revisionId: item.currentRevisionId };
  const [note, setNote] = useState("");
  const [keepDraft, setKeepDraft] = useState(false);
  const [draftStatus, setDraftStatus] = useState<string | null>(null);

  useEffect(() => {
    const saved = readDraft(scope);
    setNote(saved);
    setKeepDraft(!!saved);
    setDraftStatus(null);
    // The scope is deliberately keyed to the exact revision; drafts never migrate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locator, item.id, item.currentRevisionId]);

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
      setDraftStatus("Kept on this device only. The organizer cannot see it.");
    } else {
      setDraftStatus("This browser cannot keep drafts. Your text stays here until you leave or send it.");
    }
  }

  async function answer(kind: "current_yes" | "decline") {
    const isReview = item.pendingStep === "review-change";
    const result = await send(
      isReview
        ? {
            type: "review",
            role,
            itemId: item.id,
            revisionId: item.currentRevisionId,
            choice: kind,
            ...(kind === "decline" && note.trim() ? { message: note.trim() } : {}),
          }
        : {
            type: "reply",
            role,
            itemId: item.id,
            revisionId: item.currentRevisionId,
            kind,
            ...(kind === "decline" && note.trim() ? { message: note.trim() } : {}),
          },
    );
    if (result.ok) {
      clearDraft(scope);
      setNote("");
      setKeepDraft(false);
      setDraftStatus(null);
    }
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
  const canRespond =
    !item.currentResponse &&
    (item.pendingStep === "await-reply" || item.pendingStep === "review-change");
  const review = item.pendingStep === "review-change";

  return (
    <article className="shift-row" aria-labelledby={`vol-${item.id}-label`}>
      <div className="shift-margin" aria-hidden="true">
        <span className="open-mark" />
        <span>Request {item.currentRevisionNumber}</span>
      </div>
      <div className="shift-main">
        <div className="shift-heading">
          <h3 id={`vol-${item.id}-label`}>{item.label}</h3>
          <span className="status-pill">
            {item.status === "covered"
              ? "Saved"
              : item.status === "awaiting-save"
                ? "Yes received · not saved"
                : item.status === "declined"
                  ? "You can’t cover this"
                  : "Open"}
          </span>
        </div>
        <p className="question">{item.currentText}</p>
        {item.deferred ? (
          <p className="state-note">
            You chose to answer later. Your answer is still yours to send when you are ready.
          </p>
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
        {canRespond ? (
          <div className="reply-panel">
            {review ? (
              <p className="state-note">
                Your earlier reply is saved under its own request. Please answer the current wording separately.
              </p>
            ) : null}
            <label className="field-label" htmlFor={`note-${item.id}`}>
              Add a note or correction <span className="quiet">(optional for a no)</span>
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
            <div className="button-row">
              <button type="button" className="button button-primary" disabled={busy} onClick={() => answer("current_yes")}>
                Yes, I can cover this
              </button>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => answer("decline")}>
                I can’t cover this
              </button>
            </div>
            {!review ? (
              <div className="button-row button-row-quiet">
                <button type="button" className="text-button" disabled={busy} onClick={defer}>
                  I’ll answer later
                </button>
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => waitOrRelease(waitingHere)}
                >
                  {waitingHere ? "Let the organizer continue" : "Please wait while I answer"}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
        {waitingHere ? (
          <p className="wait-note" role="status">
            The room is waiting for you. You can answer above or let the organizer continue.
          </p>
        ) : null}
        {waitingElsewhere ? (
          <p className="quiet">The room is waiting for your answer on another shift.</p>
        ) : null}
        <History
          item={item}
          role={role}
          busy={busy}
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
