export type Role = "organizer" | "volunteer";
export type RoomMode = "shared" | "practice";
export type ViewRole = Role | "practice";
export type RevisionSource = "typed" | "speech" | "edited_speech" | "practice";
export type ResponseKind = "historical_yes" | "current_yes" | "decline" | "correction";
export type PendingStep = "await-reply" | "review-change" | null;

export interface ApiError {
  code: string;
  message: string;
  field?: string;
}

export type ApiResult<T> = ({ ok: true } & T) | { ok: false; error: ApiError };

export interface HistoryResponseView {
  id: string;
  kind: ResponseKind;
  message?: string;
  revisionId: string;
  revisionNumber: number;
  createdAt: number;
}

export interface HistoryPlacementView {
  id: string;
  revisionId: string;
  revisionNumber: number;
  responseId: string;
  createdAt: number;
}

export interface HistoryRevisionView {
  revisionId: string;
  revisionNumber: number;
  label: string;
  text: string;
  source: RevisionSource;
  createdAt: number;
  withdrawnAt?: number;
  responses: HistoryResponseView[];
  placements: HistoryPlacementView[];
}

export interface CurrentResponseView {
  id: string;
  kind: ResponseKind;
  message?: string;
  revisionId: string;
  revisionNumber: number;
  createdAt: number;
}

export interface CurrentPlacementView {
  id: string;
  revisionId: string;
  revisionNumber: number;
  responseId: string;
  createdAt: number;
}

export type ItemStatus = "open" | "awaiting-save" | "covered" | "declined" | "withdrawn";

export interface ItemView {
  id: string;
  slot: number;
  label: string;
  currentRevisionId: string;
  currentRevisionNumber: number;
  currentText: string;
  currentSource: RevisionSource;
  status: ItemStatus;
  currentResponse?: CurrentResponseView;
  currentPlacement?: CurrentPlacementView;
  deferred?: {
    revisionId: string;
    revisionNumber: number;
    since: number;
  };
  withdrawn?: {
    revisionId: string;
    revisionNumber: number;
    at: number;
  };
  pendingStep: PendingStep;
  history: HistoryRevisionView[];
}

export interface RoomView {
  locator: string;
  mode: RoomMode;
  role: ViewRole;
  changeKey: string;
  changeCounter: number;
  createdAt: number;
  expiresAt: number;
  canInvite: boolean;
  otherPresent: boolean;
  wait?: {
    itemId: string;
    revisionId: string;
    setByRole: Role;
    since: number;
  };
  items: ItemView[];
}

export interface InviteResult {
  token: string;
  expiresAt: number;
}

export interface ViewResponse {
  view: RoomView;
}

export interface StartRoomResponse {
  locator: string;
  view: RoomView;
}

export interface SessionResponse {
  hasSession: boolean;
}

export interface PulseResponse {
  counter: number;
  status: "active" | "ended";
}

export type CommandType =
  | "propose"
  | "edit"
  | "wait"
  | "releaseWait"
  | "defer"
  | "reply"
  | "review"
  | "save"
  | "withdraw";

export interface CommandRequest {
  locator: string;
  type: CommandType;
  requestId: string;
  role?: Role;
  itemId?: string;
  revisionId?: string;
  responseId?: string;
  label?: string;
  text?: string;
  source?: RevisionSource;
  kind?: ResponseKind;
  choice?: "current_yes" | "decline";
  message?: string;
  slot?: number;
}

export interface CommandResponse {
  view: RoomView;
  deduped?: boolean;
}
