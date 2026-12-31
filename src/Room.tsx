import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import type { ApiError, ApiResult, CommandRequest, CommandResponse, Role, RoomView } from "../shared/types";
import { createInvite, endRoom } from "./api";
import { clearRoomDrafts } from "./drafts";
import { expiryLabel, formatDateTime } from "./format";
import { NewItemForm } from "./NewItemForm";
import { OrganizerItem } from "./OrganizerItem";
import { VolunteerItem } from "./VolunteerItem";

type SendCommand = (
  command: Omit<CommandRequest, "locator" | "requestId">,
) => Promise<ApiResult<CommandResponse>>;

interface RoomProps {
  view: RoomView;
  busy: boolean;
  connection: "ok" | "stale" | "offline";
  notice: ApiError | null;
  send: SendCommand;
  onRefresh: () => Promise<void>;
  onRetry: () => Promise<void>;
  onMissing: () => void;
  onEnded: () => void;
}

function PulseWatcher({
  changeKey,
  counter,
  onAdvance,
  onMissing,
}: {
  changeKey: string;
  counter: number;
  onAdvance: () => void;
  onMissing: () => void;
}) {
  const pulse = useQuery(api.decisions.pulse, { changeKey });
  useEffect(() => {
    if (pulse === null || (pulse && pulse.status === "ended")) {
      onMissing();
      return;
    }
    if (pulse && pulse.counter !== counter) onAdvance();
  }, [pulse, counter, onAdvance, onMissing]);
  return null;
}

export function Room({ view, busy, connection, notice, send, onRefresh, onRetry, onMissing, onEnded }: RoomProps) {
  const [practiceRole, setPracticeRole] = useState<Role>("organizer");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteExpires, setInviteExpires] = useState<number | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);

  useEffect(() => {
    setInviteLink(null);
    setInviteExpires(null);
    setInviteError(null);
    setCopyStatus(null);
    setPracticeRole("organizer");
    setConfirmEnd(false);
  }, [view.locator]);

  const effectiveRole: Role = view.mode === "practice" ? practiceRole : (view.role as Role);
  const nextSlot = [0, 1].find((slot) => !view.items.some((item) => item.slot === slot));

  async function makeInvite() {
    setInviteBusy(true);
    setInviteError(null);
    setCopyStatus(null);
    const result = await createInvite(view.locator);
    setInviteBusy(false);
    if (!result.ok) {
      setInviteError(result.error.message);
      return;
    }
    setInviteLink(`${window.location.origin}/r/${view.locator}#invite=${result.token}`);
    setInviteExpires(result.expiresAt);
  }

  async function copyInvite() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopyStatus("Copied. Share it privately with the volunteer.");
    } catch {
      setCopyStatus("Could not copy automatically. Select the invitation above and copy it yourself.");
    }
  }

  async function finishRoom() {
    setEnding(true);
    setEndError(null);
    const result = await endRoom(view.locator);
    setEnding(false);
    if (!result.ok) {
      setEndError(result.error.message);
      return;
    }
    clearRoomDrafts(view.locator);
    onEnded();
  }

  return (
    <main className="sheet room-sheet">
      <PulseWatcher
        changeKey={view.changeKey}
        counter={view.changeCounter}
        onAdvance={() => void onRefresh()}
        onMissing={onMissing}
      />
      <header className="masthead">
        <a className="brand" href="/" aria-label="Still Open home">
          Still Open
        </a>
        <span className="edition">
          {view.mode === "practice" ? "Practice room" : "Shared roster"} · {expiryLabel(view.expiresAt)}
        </span>
      </header>

      {connection === "offline" ? (
        <div className="connection-banner" role="alert">
          <strong>Connection lost.</strong> This was the last view we checked. Your text is still here.{" "}
          <button type="button" className="text-button" onClick={() => void onRetry()}>
            Check the roster again
          </button>
        </div>
      ) : connection === "stale" ? (
        <p className="updating-note" role="status">
          Updating the roster…
        </p>
      ) : null}
      {notice ? (
        <div className="notice-banner" role="alert">
          {notice.message}
        </div>
      ) : null}

      <section className="room-intro" aria-labelledby="room-title">
        <p className="eyebrow">{view.mode === "practice" ? "Practice · one person, both seats" : `You are the ${effectiveRole}`}</p>
        <h1 id="room-title">
          {view.mode === "practice"
            ? "Try the change from both sides."
            : effectiveRole === "organizer"
              ? "What needs covering?"
              : "What can you cover?"}
        </h1>
        <p className="lede">
          {view.mode === "practice"
            ? "Use fictional shifts. Switch seats below to answer as the volunteer, then change the plan as the organizer."
            : "An answer stays with the exact wording it was given for. If the plan changes, the other person will need a fresh answer."}
        </p>
        <p className="expiry-line">
          This exercise is available until {formatDateTime(view.expiresAt)}. It cannot be used for real staffing or consequential decisions.
        </p>
      </section>

      {view.mode === "practice" ? (
        <div className="practice-switch" role="group" aria-label="Practice seat">
          <button
            type="button"
            className="switch-button"
            aria-pressed={practiceRole === "organizer"}
            onClick={() => setPracticeRole("organizer")}
          >
            Act as organizer
          </button>
          <button
            type="button"
            className="switch-button"
            aria-pressed={practiceRole === "volunteer"}
            onClick={() => setPracticeRole("volunteer")}
          >
            Act as volunteer
          </button>
        </div>
      ) : null}

      {view.mode === "shared" && view.canInvite ? (
        <section className="invite-panel" aria-labelledby="invite-title">
          <h2 id="invite-title">{view.otherPresent ? "The volunteer has joined" : "Invite the volunteer"}</h2>
          {view.otherPresent ? (
            <p className="state-note">
              You are working on the same roster. They will see a change as soon as you share it.
            </p>
          ) : inviteLink ? (
            <>
              <p>
                Send this private, one-use invitation through your usual channel. It expires {inviteExpires ? formatDateTime(inviteExpires) : "soon"} and works only once.
              </p>
              <label className="field-label" htmlFor="invite-link">
                Private invitation link
              </label>
              <div className="invite-copy">
                <input id="invite-link" className="text-input" readOnly value={inviteLink} onFocus={(event) => event.currentTarget.select()} />
                <button type="button" className="button button-secondary" onClick={() => void copyInvite()}>
                  Copy invitation
                </button>
              </div>
              <p className="quiet" role="status">{copyStatus ?? "Anyone with this link can claim the volunteer seat. Do not post it publicly."}</p>
              <button type="button" className="text-button" disabled={inviteBusy} onClick={() => void makeInvite()}>
                Replace with a new invitation
              </button>
            </>
          ) : (
            <>
              <p>
                Create one private invitation. The volunteer opens it in their own browser on their own device.
              </p>
              {inviteError ? <p className="form-error" role="alert">{inviteError}</p> : null}
              <button type="button" className="button button-primary" disabled={inviteBusy} onClick={() => void makeInvite()}>
                Create volunteer invitation
              </button>
            </>
          )}
        </section>
      ) : null}

      <section className="roster" aria-label="Roster">
        {view.items.length === 0 && effectiveRole === "volunteer" ? (
          <p className="empty-roster">
            The organizer has not added a shift yet. This page will update when they share one.
          </p>
        ) : null}
        {view.items.map((item) =>
          effectiveRole === "organizer" ? (
            <OrganizerItem key={item.id} item={item} role={effectiveRole} wait={view.wait} busy={busy} send={send} />
          ) : (
            <VolunteerItem
              key={item.id}
              item={item}
              locator={view.locator}
              expiresAt={view.expiresAt}
              role={effectiveRole}
              wait={view.wait}
              busy={busy}
              send={send}
            />
          ),
        )}
        {effectiveRole === "organizer" && nextSlot !== undefined && !view.wait ? (
          <NewItemForm key={nextSlot} slot={nextSlot} locator={view.locator} role={effectiveRole} busy={busy} send={send} />
        ) : null}
        {effectiveRole === "organizer" && view.items.length >= 2 ? (
          <p className="quiet">This exercise has both shift rows. Change one or end the exercise below.</p>
        ) : null}
      </section>

      <footer className="room-footer">
        <a className="text-button" href="/">
          Back to Still Open
        </a>
        {!confirmEnd ? (
          <button type="button" className="text-button danger-text" onClick={() => setConfirmEnd(true)}>
            End and erase this exercise
          </button>
        ) : (
          <div className="end-panel" role="alertdialog" aria-labelledby="end-title" aria-describedby="end-copy">
            <h2 id="end-title">End and erase this exercise?</h2>
            <p id="end-copy">Both people will lose access to this roster and its history. This cannot be undone.</p>
            {endError ? <p className="form-error" role="alert">{endError}</p> : null}
            <div className="button-row">
              <button type="button" className="button button-danger" disabled={ending} onClick={() => void finishRoom()}>
                End and erase this exercise
              </button>
              <button type="button" className="button button-secondary" disabled={ending} onClick={() => setConfirmEnd(false)}>
                Keep the exercise
              </button>
            </div>
          </div>
        )}
      </footer>
    </main>
  );
}
