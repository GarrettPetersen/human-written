import type {
  AssistantSuggestion,
  ReviewActivity,
  ReviewConnection,
  ReviewConnectionLabel,
  CollaboratorRole,
  DocumentKind,
  DocumentRecord,
  PasteRange,
  ProvenanceEvent,
  PublicDocument,
  SharingSettings,
  User,
  DashboardData,
  EvidenceAttestation,
  EvidencePackage,
} from "./types";
import { reportApiFailure } from "./lib/crashTelemetry";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) {
    if (response.status >= 500 && path !== "/api/telemetry/crashes") {
      reportApiFailure(path, response.status);
    }
    throw new ApiError(response.status, payload?.error ?? `Request failed with status ${response.status}.`);
  }
  return payload as T;
}

export const api = {
  config: () =>
    request<{ googleAuthConfigured: boolean; googleRedirectUri: string }>("/api/config"),
  session: () => request<{ user: User | null }>("/api/session"),
  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST" }),
  dashboard: () => request<DashboardData>("/api/dashboard"),
  updateCrashTelemetry: (enabled: boolean) =>
    request<{ enabled: boolean; decided: true }>("/api/telemetry/preference", {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }),
  documents: (archived = false) =>
    request<{ documents: DocumentRecord[] }>(`/api/documents?archived=${archived}`),
  createDocument: (kind: DocumentKind) =>
    request<DocumentRecord>("/api/documents", {
      method: "POST",
      body: JSON.stringify({ kind }),
    }),
  document: (id: string) =>
    request<{ document: DocumentRecord }>(`/api/documents/${id}`),
  saveDocument: (
    id: string,
    body: {
      revision: number;
      title: string;
      content: string;
      events: ProvenanceEvent[];
    },
  ) =>
    request<{ document: DocumentRecord }>(`/api/documents/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  archive: (id: string, archived: boolean) =>
    request<{ ok: true }>(`/api/documents/${id}/archive`, {
      method: "POST",
      body: JSON.stringify({ archived }),
    }),
  events: (id: string) =>
    request<{ document: DocumentRecord; events: ProvenanceEvent[] }>(
      `/api/documents/${id}/events`,
    ),
  evidence: (id: string) =>
    request<EvidencePackage>(`/api/documents/${id}/evidence`, { method: "POST" }),
  evidenceAttestation: (id: string) =>
    request<{ attestation: EvidenceAttestation }>(
      `/api/evidence/attestations/${encodeURIComponent(id)}`,
    ),
  sharing: (id: string) =>
    request<SharingSettings>(`/api/documents/${id}/sharing`),
  invite: (id: string, email: string, role: CollaboratorRole) =>
    request<SharingSettings>(`/api/documents/${id}/sharing`, {
      method: "POST",
      body: JSON.stringify({ email, role }),
    }),
  setLinkSharing: (id: string, enabled: boolean) =>
    request<SharingSettings>(`/api/documents/${id}/sharing`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }),
  removeCollaborator: (id: string, type: "member" | "invitation", collaboratorId: string) =>
    request<SharingSettings>(`/api/documents/${id}/sharing`, {
      method: "DELETE",
      body: JSON.stringify({ type, id: collaboratorId }),
    }),
  publicDocument: (token: string, includeProvenance = false) =>
    request<{ document: PublicDocument }>(
      `/api/shared/${encodeURIComponent(token)}${includeProvenance ? "?provenance=1" : ""}`,
    ),
  feedback: (id: string) => request<{ suggestions: AssistantSuggestion[]; activity: ReviewActivity | null }>(`/api/documents/${id}/feedback`),
  issueReviewHandoff: (id: string, signal: AbortSignal) =>
    request<{ code: string; validForMs: number }>(`/api/documents/${id}/review-handoff`, { method: "POST", signal }),
  reviewAccess: (id: string) => request<{ connections: ReviewConnection[] }>(`/api/documents/${id}/review-access`),
  libraryReviewAccess: () => request<{ connections: ReviewConnectionLabel[] }>("/api/review-library-access"),
  revokeLibraryReviewAccess: (connectionId: string) =>
    request<{ connections: ReviewConnectionLabel[] }>("/api/review-library-access", {
      method: "DELETE", body: JSON.stringify({ connectionId }),
    }),
  setReviewAccess: (id: string, connectionId: string, allowed: boolean) =>
    request<{ connections: ReviewConnection[] }>(`/api/documents/${id}/review-access`, {
      method: "PATCH", body: JSON.stringify({ connectionId, allowed }),
    }),
  updateSuggestion: (
    documentId: string,
    suggestionId: string,
    body: {
      status?: "dismissed";
      positionX?: number;
      positionY?: number;
      collapsed?: boolean;
    },
  ) => request<{ ok: true }>(
    `/api/documents/${documentId}/feedback/${encodeURIComponent(suggestionId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
  ),
};
