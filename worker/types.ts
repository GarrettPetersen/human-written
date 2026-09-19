export type AppEnv = Env & {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  OPENAI_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_ID?: string;
};

export type DocumentKind = "document" | "thread";
export type DocumentAccessRole = "owner" | "editor" | "viewer";

export type ChangeOperation = {
  from: number;
  to: number;
  inserted: string;
  removed: string;
  blockId?: string;
};

export type IncomingEvent = {
  id: string;
  kind: "type" | "paste" | "ai" | "spellcheck" | "move" | "cut" | "delete" | "title" | "thread";
  at: string;
  changes?: ChangeOperation[];
  detail?: Record<string, unknown>;
};

export type UserRow = {
  id: string;
  google_sub: string;
  email: string;
  name: string;
  avatar_url: string | null;
  is_admin: number;
  crash_telemetry_enabled: number | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  stripe_subscription_status?: string | null;
  stripe_current_period_end?: string | null;
};

export type DocumentRow = {
  id: string;
  user_id: string;
  title: string;
  kind: DocumentKind;
  content: string;
  pasted_ranges: string;
  provenance_version: number;
  revision: number;
  last_event_sequence: number;
  last_event_hash: string;
  typed_characters: number;
  pasted_characters: number;
  ai_characters: number;
  spellchecked_characters: number;
  cut_characters: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  link_sharing_enabled: number;
  public_token: string | null;
};

export type AccessDocumentRow = DocumentRow & {
  access_role: DocumentAccessRole;
  owner_id: string;
  owner_name: string;
  owner_email: string;
};
