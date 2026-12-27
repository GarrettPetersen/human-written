import {
  Archive,
  ArrowLeft,
  Check,
  Clipboard,
  Clock3,
  Download,
  FileText,
  Languages,
  MessageSquareText,
  Moon,
  RotateCcw,
  Search,
  Share2,
  Sun,
} from "lucide-react";
import { openSearchPanel } from "@codemirror/search";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { strToU8, zipSync } from "fflate";
import { ApiError, api } from "../api";
import { WritingSurface, type WritingSurfaceHandle } from "../editor/WritingSurface";
import type { ThreadEditorHandle } from "../editor/ThreadEditor";
import { rebuildPasteRanges } from "../lib/pasteRanges";
import { evidenceWriting } from "../lib/evidence";
import { parseThread, threadAsText } from "../lib/thread";
import { countWriting, type WritingCounts } from "../lib/writingCounts";
import { useRevisionStream } from "../lib/useRevisionStream";
import { lazyWithRecovery } from "../lib/lazyWithRecovery";
import { onAppUpdateAvailable } from "../lib/useAppFreshness";
import { isMobileReviewDevice, matchingConnections, preferredReviewer, reviewLaunchUrl, reviewRequest, reviewUsesCode, type AssistantId } from "../lib/reviewHandoff";
import { useReviewAccess } from "../lib/useReviewAccess";
import { useReviewHandoff } from "../lib/useReviewHandoff";
import type { ReviewActivity, AssistantSuggestion, DocumentRecord, PasteRange, ProvenanceEvent, ThreadBlock } from "../types";
import { AssistantLogo } from "./AssistantLogo";
import { ReviewDialog } from "./ReviewDialog";
import { AutoGrowingTitle } from "./AutoGrowingTitle";
import { FloatingMenu } from "./FloatingMenu";
import { HistoryModal } from "./HistoryModal";
import { SharingModal } from "./SharingModal";
import { SuggestionLayer } from "./SuggestionLayer";
import { SpellingSettings } from "./SpellingSettings";

const ThreadEditor = lazyWithRecovery("thread-editor", () =>
  import("../editor/ThreadEditor").then((module) => ({ default: module.ThreadEditor })),
);

type SaveState = "saved" | "dirty" | "saving" | "error";

type Props = {
  id: string;
  dark: boolean;
  onToggleTheme: () => void;
  onBack: () => void;
};

export function EditorPage({ id, dark, onToggleTheme, onBack }: Props) {
  const [document, setDocument] = useState<DocumentRecord | null>(null);
  const [draft, setDraft] = useState<DocumentRecord | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dirtyVersion, setDirtyVersion] = useState(0);
  const [showPaste, setShowPaste] = useState(true);
  const [selectedCounts, setSelectedCounts] = useState<WritingCounts | null>(null);
  const [history, setHistory] = useState<ProvenanceEvent[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [spellingSettings, setSpellingSettings] = useState(false);
  const [editorGeneration, setEditorGeneration] = useState(0);
  const [remoteConflict, setRemoteConflict] = useState(false);
  const [suggestions, setSuggestions] = useState<AssistantSuggestion[]>([]);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState<{ connectionId: string | null } | null>(null);
  const [reviewMenuOpen, setReviewMenuOpen] = useState(false);
  const [reviewSaveError, setReviewSaveError] = useState<string | null>(null);
  const mobileReview = isMobileReviewDevice(navigator);
  const [advanced, setAdvanced] = useState(false);
  const [activity, setActivity] = useState<ReviewActivity | null>(null);
  const [favorite, setFavorite] = useState(() => localStorage.getItem("humanpenned-review-assistant"));
  const [geometryVersion, setGeometryVersion] = useState(0);
  const draftRef = useRef<DocumentRecord | null>(null);
  const revisionRef = useRef(0);
  const pendingEvents = useRef<ProvenanceEvent[]>([]);
  const savePromise = useRef<Promise<void> | null>(null);
  const conflictRef = useRef(false);
  const remoteCheck = useRef<Promise<void> | null>(null);
  const latestRemoteRevision = useRef(0);
  const writingSurface = useRef<WritingSurfaceHandle>(null);
  const documentPreview = useRef<HTMLElement>(null);
  const threadEditor = useRef<ThreadEditorHandle>(null);
  const lastWritingSurface = useRef<Element | null>(null);
  const feedbackVersion = useRef(0);
  const feedbackEdits = useRef(new Map<string, Partial<AssistantSuggestion>>());
  const canReview = !!draft && draft.accessRole !== "viewer";
  const access = useReviewAccess(id, canReview && !draft?.archivedAt);
  const preferredAssistant = preferredReviewer(mobileReview, favorite, access.connections ?? []);
  const refreshFeedback = useCallback(async () => {
    if (!canReview) return;
    const version = ++feedbackVersion.current;
    try {
      const { suggestions: notes, activity } = await api.feedback(id);
      if (version !== feedbackVersion.current) return;
      setActivity(current => current?.posted === null && (!activity || current.updatedAt > activity.updatedAt)
        ? current : activity);
      setSuggestions(notes.map((note) => ({ ...note, ...feedbackEdits.current.get(note.id) })));
      setFeedbackError(null);
    } catch (error) {
      if (version === feedbackVersion.current) setFeedbackError(error instanceof Error ? error.message : "Could not load review feedback.");
    }
  }, [canReview, id]);

  useEffect(() => {
    setActivity(null);
    setSuggestions([]);
    feedbackEdits.current.clear();
    void refreshFeedback();
    return () => { feedbackVersion.current++; };
  }, [refreshFeedback]);

  const adoptRemote = useCallback((loaded: DocumentRecord, events: ProvenanceEvent[], announce?: string) => {
    if (loaded.kind === "thread") parseThread(loaded.content);
    const repaired = { ...loaded, pastedRanges: rebuildPasteRanges(loaded.kind, events) };
    pendingEvents.current = [];
    conflictRef.current = false;
    setRemoteConflict(false);
    setSaveError(null);
    setSaveState("saved");
    setDocument(repaired);
    setDraft(repaired);
    setSelectedCounts(null);
    draftRef.current = repaired;
    revisionRef.current = repaired.revision;
    setEditorGeneration((generation) => generation + 1);
    if (announce) {
      setToast(announce);
      window.setTimeout(() => setToast(null), 2400);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    draftRef.current = null;
    pendingEvents.current = [];
    conflictRef.current = false;
    setRemoteConflict(false);
    void api.events(id).then(
      ({ document: loaded, events }) => {
        if (!active) return;
        adoptRemote(loaded, events);
      },
      (error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error.message : "Could not open this document.");
      },
    );
    return () => { active = false; };
  }, [adoptRemote, id]);

  const checkForRemote = useCallback((authorName?: string) => {
    if (!draftRef.current || remoteCheck.current) return;
    const work = (async () => {
      if (savePromise.current) {
        await savePromise.current.catch(() => undefined);
      }
      const { document: latest } = await api.document(id);
      if (latest.revision <= revisionRef.current) return;
      if (pendingEvents.current.length > 0) {
        conflictRef.current = true;
        setRemoteConflict(true);
        setSaveState("error");
        setSaveError("A newer version was saved elsewhere while this page has local changes.");
        return;
      }
      const result = await api.events(id);
      if (pendingEvents.current.length > 0 || savePromise.current) {
        conflictRef.current = true;
        setRemoteConflict(true);
        setSaveState("error");
        setSaveError("A newer version was saved elsewhere while this page has local changes.");
        return;
      }
      if (result.document.revision > revisionRef.current) {
        adoptRemote(
          result.document,
          result.events,
          authorName ? `Updated from ${authorName}` : "Updated from another device",
        );
      }
    })().catch((error: unknown) => {
      console.error("Document sync check failed", error);
    }).finally(() => {
      remoteCheck.current = null;
      if (latestRemoteRevision.current > revisionRef.current && !conflictRef.current) {
        window.setTimeout(() => checkForRemote(), 0);
      }
    });
    remoteCheck.current = work;
  }, [adoptRemote, id]);

  useRevisionStream(
    `/api/documents/${encodeURIComponent(id)}/live`,
    ({ revision, authorName }) => {
      latestRemoteRevision.current = Math.max(latestRemoteRevision.current, revision);
      if (revision > revisionRef.current) checkForRemote(authorName);
    },
    () => { checkForRemote(); void refreshFeedback(); },
    started => {
      if (started) setActivity(current => current && current.updatedAt >= started.updatedAt ? current : started);
      else void refreshFeedback();
    },
  );

  useEffect(() => {
    function showSpellcheckError(event: Event) {
      const message = (event as CustomEvent<unknown>).detail;
      setToast(typeof message === "string" ? message : "Local spellcheck is unavailable.");
    }
    window.addEventListener("humanpenned:spellcheck-error", showSpellcheckError);
    return () => window.removeEventListener("humanpenned:spellcheck-error", showSpellcheckError);
  }, []);

  const flush = useCallback(async () => {
    if (savePromise.current) return savePromise.current;
    const current = draftRef.current;
    if (!current || pendingEvents.current.length === 0) return;
    const eventCount = pendingEvents.current.length;
    const events = pendingEvents.current.slice(0, eventCount);
    setSaveState("saving");
    setSaveError(null);
    const work = api
      .saveDocument(id, {
        revision: revisionRef.current,
        title: current.title,
        content: current.content,
        events,
      })
      .then(({ document: saved }) => {
        revisionRef.current = saved.revision;
        pendingEvents.current.splice(0, eventCount);
        setDocument(saved);
        setDraft((live) => (live ? { ...live, ...saved, title: live.title, content: live.content, pastedRanges: live.pastedRanges } : saved));
        if (draftRef.current) draftRef.current = { ...draftRef.current, revision: saved.revision, updatedAt: saved.updatedAt };
        setSaveState(pendingEvents.current.length ? "dirty" : "saved");
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 409) {
          conflictRef.current = true;
          setRemoteConflict(true);
        }
        setSaveState("error");
        setSaveError(error instanceof Error ? error.message : "The document could not be saved.");
        throw error;
      })
      .finally(() => {
        savePromise.current = null;
        if (pendingEvents.current.length > 0 && !conflictRef.current) {
          setDirtyVersion((version) => version + 1);
        }
      });
    savePromise.current = work;
    return work;
  }, [id]);

  useEffect(() => {
    if (dirtyVersion === 0) return;
    const timeout = window.setTimeout(() => void flush().catch(() => undefined), 800);
    return () => window.clearTimeout(timeout);
  }, [dirtyVersion, flush]);

  useEffect(() => {
    function beforeUnload(event: BeforeUnloadEvent) {
      if (pendingEvents.current.length === 0) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, []);

  useEffect(() => {
    const unsaved = pendingEvents.current.length > 0 || savePromise.current !== null;
    window.document.documentElement.dataset.humanpennedUnsaved = unsaved ? "true" : "false";
    if (!unsaved && window.document.documentElement.dataset.humanpennedUpdateReady === "true") {
      delete window.document.documentElement.dataset.humanpennedUpdateReady;
      window.location.reload();
    }
    return () => {
      delete window.document.documentElement.dataset.humanpennedUnsaved;
    };
  }, [saveState]);

  useEffect(() => onAppUpdateAvailable(() => {
    showToast("A Human Penned update is ready; it will load after your changes are saved");
  }), []);

  useEffect(() => {
    window.document.title = draft?.title.trim() || "Untitled";
    return () => {
      window.document.title = "Human Penned";
    };
  }, [draft?.title]);

  function updateDraft(
    patch: Partial<Pick<DocumentRecord, "title" | "content" | "pastedRanges">>,
    events: ProvenanceEvent[],
  ) {
    if (!draftRef.current || draftRef.current.accessRole === "viewer") return;
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraft(next);
    pendingEvents.current.push(...events);
    setSaveState("dirty");
    setDirtyVersion((version) => version + 1);
  }

  async function leave() {
    try {
      await drainSaves();
      onBack();
    } catch {
      // The visible save error explains why navigation was stopped.
    }
  }

  async function archive() {
    try {
      await drainSaves();
      await api.archive(id, true);
      onBack();
    } catch (error) {
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Could not archive this document.");
    }
  }

  async function openHistory() {
    setHistoryLoading(true);
    try {
      await drainSaves();
      const result = await api.events(id);
      setHistory(result.events);
    } catch (error) {
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Could not load writing history.");
    } finally {
      setHistoryLoading(false);
    }
  }

  async function exportEvidence() {
    try {
      await drainSaves();
      const evidence = await api.evidence(id);
      const writing = evidenceWriting(evidence.document);
      const zip = zipSync({
        [evidence.manifest.writingFile]: strToU8(writing),
        "manifest.json": strToU8(JSON.stringify(evidence.manifest, null, 2)),
        "document.json": strToU8(JSON.stringify(evidence.document, null, 2)),
        "events.json": strToU8(JSON.stringify(evidence.events, null, 2)),
        "HOW_TO_VERIFY.txt": strToU8(
          `Verify this evidence package at ${evidence.manifest.attestation.verificationUrl}\n\n` +
          "Drop the ZIP onto that page. Its contents are checked in your browser; Human Penned receives only the opaque attestation ID needed to confirm the exported snapshot.\n",
        ),
      });
      downloadBlob(new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" }), `${slug(evidence.document.title)}-evidence.zip`);
      showToast("Evidence package downloaded");
    } catch (error) {
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Could not export evidence.");
    }
  }

  async function copyThread() {
    if (!draft) return;
    const blocks = parseThread(draft.content);
    const { allPostsValid } = await import("../lib/xText");
    if (!allPostsValid(blocks.map((block) => block.text))) {
      showToast("Every post needs text and must fit within 280 weighted characters");
      return;
    }
    await navigator.clipboard.writeText(blocks.map((block, index) => `${index + 1}/${blocks.length}\n${block.text}`).join("\n\n"));
    showToast("Thread copied");
  }

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(null), 2400);
  }

  function focusWritingStart() {
    function attemptFocus() {
      const current = draftRef.current;
      if (!current) return false;
      return current.kind === "thread"
        ? threadEditor.current?.focusStart() ?? false
        : writingSurface.current?.focusRange(0, 0) ?? false;
    }

    if (attemptFocus()) return;
    window.requestAnimationFrame(() => {
      if (!attemptFocus()) showToast("The writing area is still loading");
    });
  }

  async function drainSaves() {
    while (pendingEvents.current.length > 0 || savePromise.current) {
      await flush();
    }
  }

  function prepareReview() {
    setReviewSaveError(null);
    void drainSaves().catch((error: unknown) => {
      setReviewSaveError(error instanceof Error ? error.message : "The draft could not be saved.");
    });
  }

  function openReview(connectionId: string | null = null) {
    setReviewOpen({ connectionId });
    prepareReview();
  }

  function rememberAssistant(id: AssistantId) {
    localStorage.setItem("humanpenned-review-assistant", id);
    setFavorite(id);
  }

  async function loadLatestVersion() {
    setSaveError(null);
    try {
      const result = await api.events(id);
      adoptRemote(result.document, result.events, "Loaded the latest saved version");
    } catch (error) {
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Could not load the latest version.");
    }
  }

  function downloadLocalVersion() {
    if (!draftRef.current) return;
    const local = draftRef.current;
    const content = local.kind === "thread" ? threadAsText(local.content) : local.content;
    const extension = local.kind === "thread" ? "txt" : "md";
    downloadBlob(new Blob([content], { type: "text/plain;charset=utf-8" }), `${slug(local.title)}-local.${extension}`);
    showToast("Local version downloaded");
  }

  function updateSuggestionLocal(
    suggestionId: string,
    patch: Partial<AssistantSuggestion>,
  ) {
    const pending = { ...feedbackEdits.current.get(suggestionId), ...patch };
    feedbackEdits.current.set(suggestionId, pending);
    setSuggestions((current) => current.map((suggestion) =>
      suggestion.id === suggestionId ? { ...suggestion, ...patch } : suggestion,
    ));
    return pending;
  }

  async function acceptSuggestion(
    suggestion: AssistantSuggestion,
    surfaceId: string | null,
    from: number,
    to: number,
  ) {
    if (!suggestion.replacement) return;
    const edit = {
      from,
      to,
      expected: suggestion.quote,
      replacement: suggestion.replacement,
      suggestionId: suggestion.id,
    };
    const applied = draftRef.current?.kind === "thread"
      ? Boolean(surfaceId && threadEditor.current?.applyAiEdit({ ...edit, blockId: surfaceId }))
      : writingSurface.current?.applyAiEdit(edit) ?? false;
    if (!applied) {
      showToast("That passage changed, so the suggestion was not applied");
      return;
    }
    const pending = updateSuggestionLocal(suggestion.id, { status: "accepted" });
    try {
      await drainSaves();
      if (feedbackEdits.current.get(suggestion.id) === pending) feedbackEdits.current.delete(suggestion.id);
      void refreshFeedback();
    } catch (error) {
      if (feedbackEdits.current.get(suggestion.id) === pending) feedbackEdits.current.delete(suggestion.id);
      setFeedbackError(error instanceof Error ? error.message : "Could not record the accepted suggestion.");
    }
  }

  function patchSuggestion(
    suggestion: AssistantSuggestion,
    local: Partial<AssistantSuggestion>,
    remote: Parameters<typeof api.updateSuggestion>[2],
  ) {
    const pending = updateSuggestionLocal(suggestion.id, local);
    void api.updateSuggestion(id, suggestion.id, remote).then(
      () => {
        if (feedbackEdits.current.get(suggestion.id) !== pending) return;
        feedbackEdits.current.delete(suggestion.id);
        void refreshFeedback();
      },
      (error: unknown) => {
        if (feedbackEdits.current.get(suggestion.id) !== pending) return;
        feedbackEdits.current.delete(suggestion.id);
        setSuggestions((current) => current.map((note) => note.id === suggestion.id ? suggestion : note));
        setFeedbackError(error instanceof Error ? error.message : "Could not update the suggestion.");
      },
    );
  }

  const kind = draft?.kind;
  const content = draft?.content;
  const totalCounts = useMemo(() => {
    if (content === undefined) return null;
    return countWriting(kind === "thread" ? parseThread(content).map((block) => block.text) : [content]);
  }, [content, kind]);
  const counts = selectedCounts ?? totalCounts;
  const hasDocumentPreview = kind === "document" && draft?.accessRole === "viewer";
  useEffect(() => {
    if (!hasDocumentPreview) return;
    function updatePreviewSelection() {
      const selection = window.getSelection();
      const preview = documentPreview.current;
      const selected = selection && !selection.isCollapsed && preview?.contains(selection.anchorNode) &&
        preview.contains(selection.focusNode) ? selection.toString() : "";
      setSelectedCounts(selected ? countWriting([selected]) : null);
    }
    window.document.addEventListener("selectionchange", updatePreviewSelection);
    return () => window.document.removeEventListener("selectionchange", updatePreviewSelection);
  }, [hasDocumentPreview]);
  const pastedSpanCount = draft?.pastedRanges.filter((range) => range.sourceKind === undefined || range.sourceKind === "external").length ?? 0;
  const aiSpanCount = draft?.pastedRanges.filter((range) => range.sourceKind === "ai").length ?? 0;
  const spellcheckedSpanCount = draft?.pastedRanges.filter((range) => range.sourceKind === "spellcheck").length ?? 0;
  const savedForReview = saveState === "saved" && !pendingEvents.current.length && !savePromise.current;
  const handoff = useReviewHandoff(id, !!draft && canReview && !draft.archivedAt && savedForReview &&
    (advanced || ((reviewOpen !== null || reviewMenuOpen) && !!preferredAssistant && reviewUsesCode(preferredAssistant.id))));

  if (loadError) {
    return <main className="load-state"><p className="notice notice--error">{loadError}</p><button className="button" onClick={onBack}>Back to documents</button></main>;
  }
  if (!draft || !document) return <main className="load-state">Opening the page…</main>;
  const editable = draft.accessRole !== "viewer";
  const reviewPrompt = reviewRequest(window.location.origin, id, draft.title);
  const handoffPrompt = handoff.code ? reviewRequest(window.location.origin, id, draft.title, handoff.code) : null;
  const preferredReviewUrl = preferredAssistant && savedForReview &&
    (reviewUsesCode(preferredAssistant.id) || matchingConnections(preferredAssistant, access.connections ?? []).some(c => c.allowed))
    ? reviewLaunchUrl(preferredAssistant.id, reviewPrompt, handoffPrompt)
    : undefined;

  function editorSurfaces() {
    if (draft?.kind === "thread") return threadEditor.current?.surfaces() ?? [];
    const view = writingSurface.current?.view();
    return view ? [{ id: null, view }] : [];
  }

  function openFind() {
    const surfaces = editorSurfaces();
    const target = surfaces.find(({ view }) => view.dom === lastWritingSurface.current) ?? surfaces[0];
    return target ? openSearchPanel(target.view) : false;
  }

  return (
    <main className={`editor-page ${showPaste ? "show-paste" : "hide-paste"}`}
      onFocusCapture={(event) => {
        const surface = event.target.closest(".cm-editor");
        if (surface) lastWritingSurface.current = surface;
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.shiftKey || event.altKey || !(event.metaKey || event.ctrlKey) ||
          event.key.toLowerCase() !== "f" || !(event.target instanceof Element) || event.target.closest('dialog, [role="dialog"]')) return;
        if (openFind()) event.preventDefault();
      }}>
      <header className="editor-chrome">
        <button className="editor-chrome__back" onClick={() => void leave()}><ArrowLeft size={16} /> Documents</button>
        <div className={`save-indicator save-indicator--${saveState}`} title={saveError ?? undefined}>
          {saveState === "saved" ? <Check size={13} /> : <i />}
          {!editable ? "View only" : saveState === "saved" ? "Saved" : saveState === "saving" ? "Saving" : saveState === "error" ? "Save failed" : "Unsaved"}
        </div>
      </header>

      <section className={`page ${draft.kind === "thread" ? "page--thread" : ""}`}>
        {editable ? (
          <AutoGrowingTitle
            value={draft.title}
            onEnter={focusWritingStart}
            onChange={(title) => {
              const before = draftRef.current?.title ?? "";
              updateDraft({ title }, [{ id: crypto.randomUUID(), kind: "title", at: new Date().toISOString(), detail: { before, after: title } }]);
            }}
            onBlur={() => {
              if (draftRef.current?.title.trim()) return;
              updateDraft(
                { title: "Untitled" },
                [{ id: crypto.randomUUID(), kind: "title", at: new Date().toISOString(), detail: { before: "", after: "Untitled" } }],
              );
            }}
          />
        ) : (
          <h1 className="page__title page__title--viewer">{draft.title}</h1>
        )}
        {draft.kind === "document" ? (
          editable ? (
            <WritingSurface
              ref={writingSurface}
              key={`document-${editorGeneration}`}
              documentId={id}
              initialValue={draft.content}
              initialRanges={draft.pastedRanges}
              variant="page"
              autoFocus={!draft.content}
              onChange={(content, pastedRanges, events) => updateDraft({ content, pastedRanges }, events)}
              onSelectionChange={setSelectedCounts}
              onGeometryChange={() => setGeometryVersion((version) => version + 1)}
            />
          ) : (
            <article className="markdown-preview document-viewer" ref={documentPreview}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{draft.content}</ReactMarkdown>
            </article>
          )
        ) : (
          <Suspense fallback={<div className="thread-loading">Preparing the thread counter…</div>}>
            <ThreadEditor
              ref={threadEditor}
              key={`thread-${editorGeneration}`}
              documentId={id}
              initialContent={draft.content}
              initialRanges={draft.pastedRanges}
              showPaste={showPaste}
              readOnly={!editable}
              onChange={(content, pastedRanges, events) => updateDraft({ content, pastedRanges }, events)}
              onSelectionChange={setSelectedCounts}
              onNotice={showToast}
              onGeometryChange={() => setGeometryVersion((version) => version + 1)}
            />
          </Suspense>
        )}
      </section>

      <div className="page-metrics" aria-live="polite">
        {counts && <span>
          {counts.words.toLocaleString()} {counts.words === 1 ? "word" : "words"} ·{" "}
          {counts.characters.toLocaleString()} {counts.characters === 1 ? "character" : "characters"}
          {selectedCounts && " selected"}
        </span>}
        <span>{pastedSpanCount} pasted {pastedSpanCount === 1 ? "span" : "spans"}</span>
        {aiSpanCount > 0 && <span>{aiSpanCount} AI-assisted {aiSpanCount === 1 ? "span" : "spans"}</span>}
        {spellcheckedSpanCount > 0 && <span>{spellcheckedSpanCount} spellchecked {spellcheckedSpanCount === 1 ? "span" : "spans"}</span>}
      </div>

      {saveError && <div className="save-error" role="alert">
        <span>{saveError}</span>
        {remoteConflict && <div>
          <button onClick={downloadLocalVersion}>Download my version</button>
          <button onClick={() => void loadLatestVersion()}><RotateCcw size={13} /> Load latest</button>
        </div>}
      </div>}
      {toast && <div className="toast" role="status">{toast}</div>}
      {feedbackError && <div className="toast" role="alert">{feedbackError} <button onClick={() => void refreshFeedback()}>Reload feedback</button></div>}

      <FloatingMenu onOpenChange={open => {
        setReviewMenuOpen(open);
        if (open && editable && preferredAssistant && !savedForReview) prepareReview();
      }}>
        {editable && !draft.archivedAt && <>
          {preferredAssistant && preferredReviewUrl && <a data-close-menu href={preferredReviewUrl}
            target={preferredAssistant.web && !mobileReview ? "_blank" : undefined} rel="noreferrer"
            onClick={reviewUsesCode(preferredAssistant.id) ? () => window.setTimeout(handoff.renew, 0) : undefined}>
            <AssistantLogo brand={preferredAssistant.brand} /> {`Review with ${preferredAssistant.name.replace(/ Web$/, "")}`}
          </a>}
          <button data-close-menu onClick={() => openReview()}><MessageSquareText size={16} /> {preferredReviewUrl ? "Review options…" : "Get feedback…"}</button>
        </>}
        <button onClick={() => void leave()}><ArrowLeft size={16} /> All documents</button>
        {(editable || draft.kind === "thread") && <button onClick={openFind}><Search size={16} /> {draft.kind === "thread" ? "Find in post" : "Find in document"}</button>}
        {draft.kind === "thread" && <button onClick={() => void copyThread()}><Clipboard size={16} /> Copy finished thread</button>}
        <button onClick={() => void openHistory()} disabled={historyLoading}><Clock3 size={16} /> {historyLoading ? "Loading history…" : "Writing history"}</button>
        <button onClick={() => setShowPaste((value) => !value)}><FileText size={16} /> {showPaste ? "Hide provenance marks" : "Show provenance marks"}</button>
        <button onClick={() => void exportEvidence()}><Download size={16} /> Evidence package</button>
        <button onClick={() => setSpellingSettings(true)}><Languages size={16} /> Spelling</button>
        {draft.accessRole === "owner" && <button onClick={() => setSharing(true)}><Share2 size={16} /> Share</button>}
        <button onClick={onToggleTheme}>{dark ? <Sun size={16} /> : <Moon size={16} />} {dark ? "Light page" : "Dark page"}</button>
        {draft.accessRole === "owner" && <button className="menu-danger" onClick={() => void archive()}><Archive size={16} /> Archive</button>}
      </FloatingMenu>

      {reviewOpen && <ReviewDialog onDocuments={() => void leave()} preferred={preferredAssistant} access={access} onAdvanced={setAdvanced} prompt={reviewPrompt} mobile={mobileReview} ready={savedForReview}
        handoffPrompt={handoffPrompt} handoffError={handoff.error} onRenewHandoff={handoff.renew}
        focusedConnectionId={reviewOpen.connectionId}
        saveError={reviewSaveError ?? (saveState === "error" ? saveError : null)} onRetry={prepareReview}
        onChoose={rememberAssistant} onClose={() => { setAdvanced(false); setReviewOpen(null); }} />}

      {editable && (
        <SuggestionLayer
          content={draft.content}
          activity={savedForReview && activity?.revision === revisionRef.current ? activity : null}
          suggestions={suggestions}
          editorSurfaces={editorSurfaces}
          geometryVersion={geometryVersion}
          onManageAccess={draft.archivedAt ? undefined : openReview}
          onAccept={(suggestion, surfaceId, from, to) => void acceptSuggestion(suggestion, surfaceId, from, to)}
          onDismiss={(suggestion) => patchSuggestion(
            suggestion,
            { status: "dismissed" },
            { status: "dismissed" },
          )}
          onCollapse={(suggestion, collapsed) => patchSuggestion(
            suggestion,
            { collapsed },
            { collapsed },
          )}
          onMove={(suggestion, position) => patchSuggestion(
            suggestion,
            { position },
            { positionX: position.x, positionY: position.y },
          )}
        />
      )}

      {history && <HistoryModal title={draft.title} kind={draft.kind} events={history} onClose={() => setHistory(null)} />}
      {spellingSettings && <SpellingSettings onClose={() => {
        setSpellingSettings(false);
        setSelectedCounts(null);
        setEditorGeneration((generation) => generation + 1);
      }} />}
      {sharing && (
        <SharingModal
          revision={revisionRef.current}
          documentId={id}
          title={draft.title}
          kind={draft.kind}
          ownerName={draft.owner.name}
          onClose={() => setSharing(false)}
        />
      )}
    </main>
  );
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "humanpenned";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
