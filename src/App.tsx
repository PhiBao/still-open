import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, ApiResult, CommandRequest, CommandResponse, RoomView } from "../shared/types";
import {
  getRoomView,
  newRequestId,
  redeemInvite,
  sendCommand as postCommand,
  startRoom,
} from "./api";
import { Room } from "./Room";
import { clearRoomDrafts } from "./drafts";
import { clearReturn, getReturn, saveReturn } from "./returns";
import proof from "../proof/changed-shift.json";

function roomLocatorFromPath(): string | null {
  const match = window.location.pathname.match(/^\/r\/([^/]+)\/?$/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function takeInviteToken(): string | null {
  const raw = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
  const params = new URLSearchParams(raw);
  const token = params.get("invite");
  if (window.location.hash) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  return token && token.length >= 20 ? token : null;
}

interface PendingCommand {
  requestId: string;
  command: Omit<CommandRequest, "locator" | "requestId">;
}

function HomeScreen() {
  const [starting, setStarting] = useState<"shared" | "practice" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [returnInfo] = useState(() => getReturn());

  async function start(mode: "shared" | "practice") {
    setStarting(mode);
    setError(null);
    const result = await startRoom(mode);
    if (!result.ok) {
      setStarting(null);
      setError(result.error.message);
      return;
    }
    window.history.pushState(null, "", `/r/${result.locator}`);
    window.location.reload();
  }

  return (
    <main className="sheet home-sheet">
      <header className="masthead">
        <span className="brand">Still Open</span>
        <span className="edition">Volunteer rota</span>
      </header>
      <section className="home-hero" aria-labelledby="home-title">
        <p className="eyebrow">A shared decision that survives a change of plan</p>
        <h1 id="home-title">An answer belongs to the question it was given for.</h1>
        <p className="lede">
          Let a volunteer answer in their own time. If the organizer changes the shift while they are away, their earlier “yes” stays with the earlier wording. The roster needs a fresh answer for the new one.
        </p>
        <div className="button-row home-actions">
          <button type="button" className="button button-primary" disabled={starting !== null} onClick={() => void start("practice")}>
            {starting === "practice" ? "Opening practice…" : "Try both roles"}
          </button>
          <button type="button" className="button button-secondary" disabled={starting !== null} onClick={() => void start("shared")}>
            {starting === "shared" ? "Opening a shared room…" : "Start with someone"}
          </button>
          {returnInfo ? (
            <a className="button button-secondary" href={`/r/${returnInfo.locator}`}>
              Continue your exercise
            </a>
          ) : null}
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <p className="quiet home-note">
          No account or microphone needed. Practice uses fictional shifts. A shared room lasts 72 hours and needs each person’s own browser.
        </p>
      </section>

      <section className="example-sheet" aria-labelledby="example-title">
        <div className="example-heading">
          <p className="eyebrow">Observed scripted walkthrough · separate browser profiles</p>
          <h2 id="example-title">Friday’s yes is not Saturday’s.</h2>
        </div>
        <div className="example-compare example-compare-three">
          {proof.history.map((entry) => (
            <div
              className={`example-request ${entry.request === 3 ? "example-current" : "example-earlier"}`}
              key={entry.request}
            >
              <span className="revision-role">
                {entry.request === 3 ? "Current" : "Earlier"} · request {entry.request}
              </span>
              <p className="example-shift">Doors</p>
              <p className="example-question">“{entry.text}”</p>
              <p className="example-open">{entry.outcome}</p>
            </div>
          ))}
        </div>
        <p className="quiet">
          Scripted on the hosted development deployment in separate browser profiles. An untouched Chairs shift stayed covered.{" "}
          <a href="https://github.com/PhiBao/still-open/blob/main/proof/changed-shift.json">Read the sanitized proof record</a>. The record covers the technical correction path.
        </p>
      </section>

      <section className="how-sheet" aria-labelledby="how-title">
        <h2 id="how-title">How it works</h2>
        <ol className="steps-list">
          <li>
            <strong>Say one question.</strong> The organizer types it or checks a short spoken transcription before sharing.
          </li>
          <li>
            <strong>Let the volunteer choose.</strong> They can answer now, ask the room to wait, or come back later. A draft is private unless they send it.
          </li>
          <li>
            <strong>Change the plan safely.</strong> A changed shift is a new request. An earlier yes stays visible under its original wording, but it cannot fill the new one.
          </li>
        </ol>
        <p className="quiet">
          Still Open protects this shared record. It cannot control promises made in another chat or meeting, and it is not for medical, legal, or other consequential consent.
        </p>
      </section>
    </main>
  );
}

function JoinScreen({
  locator,
  token,
  onJoined,
}: {
  locator: string;
  token: string;
  onJoined: () => void;
}) {
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setJoining(true);
    setError(null);
    const result = await redeemInvite(locator, token);
    setJoining(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    onJoined();
  }

  return (
    <main className="sheet join-sheet">
      <header className="masthead">
        <a className="brand" href="/">Still Open</a>
        <span className="edition">Private invitation</span>
      </header>
      <h1>Join as the volunteer.</h1>
      <p className="lede">
        You will see the shifts the organizer wants covered. You can answer in your own time, ask them to wait, or come back later on this same browser.
      </p>
      <ul className="plain-list">
        <li>The invitation works once and claims this browser as the volunteer seat.</li>
        <li>Use fictional, non-sensitive plans. This exercise expires after 72 hours.</li>
        <li>Only the organizer’s deliberately shared question goes to speech transcription. Your typed drafts stay on this device.</li>
      </ul>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="button-row">
        <button type="button" className="button button-primary" disabled={joining} onClick={() => void join()}>
          {joining ? "Joining…" : "Join as the volunteer"}
        </button>
        <a className="button button-secondary" href="/">Not now</a>
      </div>
      <p className="quiet">
        Already joined? Return using your original link in this browser. A different browser cannot reclaim the seat.
      </p>
    </main>
  );
}

function FatalScreen({ message }: { message: string }) {
  return (
    <main className="sheet">
      <header className="masthead">
        <a className="brand" href="/">Still Open</a>
        <span className="edition">Roster unavailable</span>
      </header>
      <h1>We can’t open this roster here.</h1>
      <p className="lede" role="alert">{message}</p>
      <p className="quiet">A roster is tied to the browser where it was started or joined. Nothing has been changed.</p>
      <a className="button button-primary" href="/">Back to Still Open</a>
    </main>
  );
}

export function App() {
  const [locator] = useState<string | null>(() => roomLocatorFromPath());
  const [inviteToken, setInviteToken] = useState<string | null>(() => takeInviteToken());
  const [view, setView] = useState<RoomView | null>(null);
  const [loading, setLoading] = useState(!!locator);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<ApiError | null>(null);
  const [connection, setConnection] = useState<"ok" | "stale" | "offline">("ok");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const pending = useRef<PendingCommand | null>(null);
  const viewRef = useRef<RoomView | null>(null);
  viewRef.current = view;

  const handleMissing = useCallback(() => {
    if (locator) clearRoomDrafts(locator);
    clearReturn();
    setView(null);
    setNotice(null);
    setConnection("ok");
    setFatalError("That exercise has ended or is no longer available.");
  }, [locator]);

  const refreshView = useCallback(async (silent = false) => {
    if (!locator || inFlight.current) return;
    inFlight.current = true;
    if (!silent) setConnection((current) => (current === "offline" ? current : "stale"));
    const result = await getRoomView(locator);
    inFlight.current = false;
    if (result.ok) {
      saveReturn(result.view.locator, result.view.expiresAt);
      setView(result.view);
      setConnection("ok");
      setFatalError(null);
      setLoading(false);
      return;
    }
    setLoading(false);
    if (result.error.code === "network") {
      setConnection("offline");
      return;
    }
    if (["not-found", "ended", "expired", "session-expired"].includes(result.error.code)) {
      handleMissing();
      return;
    }
    setFatalError(result.error.message);
  }, [locator, handleMissing]);

  useEffect(() => {
    if (locator && !inviteToken) void refreshView(true);
  }, [locator, inviteToken, refreshView]);

  const send = useCallback(async (command: Omit<CommandRequest, "locator" | "requestId">): Promise<ApiResult<CommandResponse>> => {
    if (!locator) {
      return { ok: false, error: { code: "not-found", message: "This roster is not available." } };
    }
    setBusy(true);
    setNotice(null);
    const requestId = newRequestId();
    pending.current = { requestId, command };
    const result = await postCommand(locator, command, requestId);
    setBusy(false);
    if (result.ok) {
      pending.current = null;
      setView(result.view);
      setConnection("ok");
      return result;
    }
    if (result.error.code === "network") {
      setConnection("offline");
      setNotice(result.error);
      return result;
    }
    pending.current = null;
    setNotice(result.error);
    if (["not-found", "ended", "expired", "session-expired"].includes(result.error.code)) {
      handleMissing();
    } else if (result.error.code === "stale-revision" || result.error.code === "workflow-stale") {
      void refreshView(true);
    }
    return result;
  }, [locator, refreshView, handleMissing]);

  const retryConnection = useCallback(async () => {
    if (!locator) return;
    const retry = pending.current;
    if (!retry) {
      await refreshView(false);
      return;
    }
    setBusy(true);
    const result = await postCommand(locator, retry.command, retry.requestId);
    setBusy(false);
    if (result.ok) {
      pending.current = null;
      setView(result.view);
      setConnection("ok");
      setNotice(null);
      return;
    }
    if (result.error.code === "network") {
      setConnection("offline");
      setNotice(result.error);
      return;
    }
    pending.current = null;
    setNotice(result.error);
    setConnection("ok");
    void refreshView(true);
  }, [locator, refreshView]);

  if (!locator) return <HomeScreen />;

  if (inviteToken) {
    return (
      <JoinScreen
        locator={locator}
        token={inviteToken}
        onJoined={() => {
          setInviteToken(null);
          setLoading(true);
          void refreshView(true);
        }}
      />
    );
  }

  if (fatalError) return <FatalScreen message={fatalError} />;
  if (loading && !view) {
    return (
      <main className="sheet">
        <header className="masthead">
          <span className="brand">Still Open</span>
          <span className="edition">Shared roster</span>
        </header>
        <p className="lede" role="status">Checking your roster…</p>
      </main>
    );
  }
  if (!view) {
    return <FatalScreen message="That roster is not available in this browser." />;
  }
  return (
    <Room
      view={view}
      busy={busy}
      connection={connection}
      notice={notice}
      send={send}
      onRefresh={() => refreshView(true)}
      onRetry={retryConnection}
      onMissing={handleMissing}
      onEnded={() => {
        clearReturn();
        window.history.pushState(null, "", "/");
        window.location.reload();
      }}
    />
  );
}
