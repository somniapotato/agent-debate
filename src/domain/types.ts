export type Side = "P" | "R";
export type RowKind = "F" | "N" | "C";
export type Level = "L1" | "L2" | "L3" | "L4" | "L5";
export type EvidenceType = "code" | "repro" | "log" | "test" | "doc" | "screen";
export type RoomState = "lobby" | "turn_p" | "turn_r" | "agreed" | "needs_human" | "abandoned";

export interface Anchor {
  repo: string;
  branch: string;
  commit: string;
  env: string;
  client?: string;
}

export interface EvidenceInput {
  ref: string;
  type: EvidenceType;
  locator: string;
  content: string;
  level?: Level;
}

export interface RowInput {
  kind: RowKind;
  key: string;
  text: string;
  evidenceRefs?: string[];
  level?: Level;
  status?: "assert" | "no-access";
  derives?: string[];
}

export interface StoredRow {
  side: Side;
  kind: RowKind;
  key: string;
  text: string;
  evidence: string[];
  level?: Level;
  status: "assert" | "no-access";
  derives: string[];
}

export interface EvidenceRecord {
  code: string;
  type: EvidenceType;
  locator: string;
  content: string;
  level?: Level;
  side: Side;
  roundAdded: number;
}

export interface Room {
  id: string;
  topic: string;
  anchor: Anchor;
  hint: string | null;
  state: RoomState;
  currentTurn: Side | null;
  round: number;
  maxRounds: number;
  createdAt: number;
  expiresAt: number;
}
