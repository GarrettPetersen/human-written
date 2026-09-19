export type User = {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  isAdmin: boolean;
  crashTelemetryEnabled: boolean;
  crashTelemetryDecided: boolean;
};

export type DashboardData = {
  generatedAt: string;
  overview: {
    users: number;
    documents: number;
    openDocuments: number;
    threads: number;
    sharedDocuments: number;
    collaborators: number;
    activeWriters30d: number;
    totalEdits: number;
    editsToday: number;
    currentCharacters: number;
    typedCharacters: number;
    pastedCharacters: number;
    aiCharacters: number;
    spellcheckedCharacters: number;
    cutCharacters: number;
    aiTurns: number;
    acceptedSuggestions: number;
  };
  activity: Array<{ day: string; edits: number; writers: number }>;
  admin: {
    month: string;
    finance: {
      monthlyRecurringRevenueUsd: number;
      activePro: number;
      trialing: number;
      paymentAttention: number;
      estimatedTokenCostUsd: number;
      tokenCostComplete: boolean;
      unpricedModels: string[];
      grossAfterTokenCostUsd: number;
      webRequests: number;
      costNote: string;
    };
    ai: {
      requests: number;
      inputTokens: number;
      outputTokens: number;
      usedUnits: number;
      openSuggestions: number;
      acceptedSuggestions: number;
      dismissedSuggestions: number;
    };
    operations: {
      activeSessions: number;
      openInvitations: number;
    };
    research: Record<"wikipedia" | "brave" | "openai", {
      calls: number;
      successes: number;
      failures: number;
      averageLatencyMs: number | null;
      lastSuccessAt: string | null;
      lastFailureAt: string | null;
    }>;
    telemetry: {
      reports24h: number;
      reports7d: number;
      affectedWriters7d: number;
      latestReportAt: string | null;
      enabledWriters: number;
      decidedWriters: number;
      totalWriters: number;
      activity: Array<{ day: string; reports: number; writers: number }>;
      topIssues: Array<{
        fingerprint: string;
        category: "render" | "runtime" | "rejection" | "api";
        errorName: string;
        route: string;
        browser: string;
        build: string;
        reports: number;
        writers: number;
        lastSeenAt: string;
      }>;
    };
    recentUsers: Array<{
      id: string;
      name: string;
      email: string;
      isAdmin: boolean;
      plan: "Free" | "Pro";
      subscriptionStatus: string | null;
      documents: number;
      aiUnits: number;
      createdAt: string;
      updatedAt: string;
    }>;
    monthlyUsage: Array<{
      month: string;
      requests: number;
      webRequests: number;
      inputTokens: number;
      outputTokens: number;
      usedUnits: number;
    }>;
  } | null;
};

export type DocumentKind = "document" | "thread";
export type DocumentAccessRole = "owner" | "editor" | "viewer";
export type CollaboratorRole = Exclude<DocumentAccessRole, "owner">;

export type PasteRange = {
  from: number;
  to: number;
  sourceEventId?: string;
  sourceKind?: "external" | "ai" | "spellcheck";
  blockId?: string;
};

export type ChangeOperation = {
  from: number;
  to: number;
  inserted: string;
  removed: string;
  blockId?: string;
};

export type ProvenanceEvent = {
  id: string;
  kind: "create" | "type" | "paste" | "ai" | "spellcheck" | "move" | "cut" | "delete" | "title" | "thread";
  at: string;
  changes?: ChangeOperation[];
  detail?: Record<string, unknown>;
  sequence?: number;
  previousHash?: string;
  eventHash?: string;
  hashPayload?: string;
  author?: {
    userId: string | null;
    name: string;
    email: string;
  };
};

export type EvidenceDocument = {
  title: string;
  kind: DocumentKind;
  content: string;
  pastedRanges: PasteRange[];
};

export type EvidenceManifestCore = {
  format: "humanpenned-evidence-v4";
  generatedAt: string;
  documentId: string;
  title: string;
  kind: DocumentKind;
  revision: number;
  createdAt: string;
  updatedAt: string;
  writingFile: string;
  writingSha256: string;
  contentSha256: string;
  finalEventHash: string;
  eventCount: number;
  contributors: Array<{ userId: string | null; name: string; email: string }>;
  processTotals: {
    typedCharacters: number;
    pastedCharacters: number;
    aiAssistedCharacters: number;
    spellcheckedCharacters: number;
    cutCharacters: number;
  };
  note: string;
};

export type EvidenceManifest = EvidenceManifestCore & {
  attestation: {
    id: string;
    algorithm: "SHA-256";
    payloadSha256: string;
    verificationUrl: string;
  };
};

export type EvidencePackage = {
  manifest: EvidenceManifest;
  document: EvidenceDocument;
  events: ProvenanceEvent[];
};

export type EvidenceAttestation = {
  id: string;
  payloadSha256: string;
  documentTitle: string;
  documentKind: DocumentKind;
  documentRevision: number;
  documentUpdatedAt: string;
  generatedAt: string;
  contentSha256: string;
  finalEventHash: string;
  eventCount: number;
};

export type DocumentRecord = {
  id: string;
  title: string;
  kind: DocumentKind;
  content: string;
  pastedRanges: PasteRange[];
  revision: number;
  lastEventHash: string;
  typedCharacters: number;
  pastedCharacters: number;
  aiCharacters: number;
  spellcheckedCharacters: number;
  cutCharacters: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  accessRole: DocumentAccessRole;
  owner: {
    id: string;
    name: string;
    email: string;
  };
};

export type Collaborator = {
  id: string;
  type: "member" | "invitation";
  name: string | null;
  email: string;
  role: CollaboratorRole;
};

export type SharingSettings = {
  linkEnabled: boolean;
  linkUrl: string | null;
  collaborators: Collaborator[];
};

export type PublicDocument = Pick<
  DocumentRecord,
  "id" | "title" | "kind" | "content" | "revision" | "updatedAt"
> & {
  owner: { id: string; name: string };
  provenance: {
    pastedRanges: PasteRange[];
    typedCharacters: number;
    pastedCharacters: number;
    aiCharacters: number;
    spellcheckedCharacters: number;
    cutCharacters: number;
  } | null;
};

export type ThreadBlock = {
  id: string;
  text: string;
};

export type AssistantSource = {
  url: string;
  title: string;
};

export type AssistantMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  promptKind: "prompt" | "editing_pass" | null;
  webRequested: boolean;
  webUsed: boolean;
  sources: AssistantSource[];
  createdAt: string;
};

export type SuggestionCategory = "typo" | "grammar" | "clarity" | "structure" | "style" | "fact";

export type AssistantSuggestion = {
  id: string;
  messageId: string;
  category: SuggestionCategory;
  quote: string;
  occurrence: number;
  from: number;
  to: number;
  explanation: string;
  replacement: string | null;
  status: "open" | "accepted" | "dismissed";
  position: { x: number; y: number } | null;
  collapsed: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AssistantEntitlement = {
  plan: "free" | "pro";
  planName: string;
  usage: { usedAiUnits: number };
  limits: { monthlyAiUnits: number };
};

export type BillingStatus = AssistantEntitlement & {
  monthlyPriceUsd: number;
  subscriptionStatus: string | null;
  currentPeriodEnd: string | null;
  tiers: {
    free: { id: "free"; name: string; monthlyPriceUsd: number; monthlyAiUnits: number };
    pro: { id: "pro"; name: string; monthlyPriceUsd: number; monthlyAiUnits: number };
  };
};
