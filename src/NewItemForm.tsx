import { useState } from "react";
import type { ApiResult, CommandRequest, CommandResponse, RevisionSource, Role } from "../shared/types";
import { SpeechCapture } from "./SpeechCapture";

type SendCommand = (
  command: Omit<CommandRequest, "locator" | "requestId">,
) => Promise<ApiResult<CommandResponse>>;

interface NewItemFormProps {
  slot: number;
  locator: string;
  role: Role;
  busy: boolean;
  send: SendCommand;
}

export function NewItemForm({ slot, locator, role, busy, send }: NewItemFormProps) {
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const [source, setSource] = useState<RevisionSource>("typed");
  const [localError, setLocalError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLocalError(null);
    const result = await send({
      type: "propose",
      role,
      slot,
      label,
      text,
      source,
    });
    if (result.ok) {
      setLabel("");
      setText("");
      setSource("typed");
    } else {
      setLocalError(result.error.message);
    }
  }

  return (
    <form className="new-shift" onSubmit={submit} aria-label={`Add shift ${slot + 1}`}>
      <h3>Add a shift</h3>
      <label className="field-label" htmlFor={`new-label-${slot}`}>
        Short shift name
      </label>
      <input
        id={`new-label-${slot}`}
        className="text-input"
        maxLength={48}
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        placeholder="Doors"
        required
      />
      <label className="field-label" htmlFor={`new-text-${slot}`}>
        Question to the volunteer
      </label>
      <textarea
        id={`new-text-${slot}`}
        className="text-input"
        rows={3}
        maxLength={240}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          if (source !== "typed") setSource("edited_speech");
        }}
        placeholder="Can you cover Friday evening?"
        required
      />
      <p className="quiet">
        Type the exact wording the volunteer should answer. The question is saved as request 1.
      </p>
      <SpeechCapture
        locator={locator}
        role={role}
        onText={(transcript) => {
          setText(transcript);
          setSource("speech");
        }}
      />
      {localError ? (
        <p className="form-error" role="alert">
          {localError}
        </p>
      ) : null}
      <button type="submit" className="button button-primary" disabled={busy}>
        Share this question
      </button>
    </form>
  );
}
