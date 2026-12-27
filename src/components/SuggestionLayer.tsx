import { Check, Minus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EditorView } from "@codemirror/view";
import { rememberAiClipboard } from "../lib/aiClipboard";
import { locateReviewAnchor } from "../lib/reviewAnchors";
import type { AssistantSuggestion, ReviewActivity } from "../types";

type Props = {
  content: string;
  suggestions: AssistantSuggestion[];
  activity: ReviewActivity | null;
  editorSurfaces: () => SuggestionSurface[];
  geometryVersion: number;
  onAccept: (suggestion: AssistantSuggestion, surfaceId: string | null, from: number, to: number) => void;
  onDismiss: (suggestion: AssistantSuggestion) => void;
  onMove: (suggestion: AssistantSuggestion, position: { x: number; y: number }) => void;
  onCollapse: (suggestion: AssistantSuggestion, collapsed: boolean) => void;
  onManageAccess?: (connectionId: string) => void;
};

export type SuggestionSurface = {
  id: string | null;
  view: EditorView;
};

type RenderedSuggestion = {
  suggestion: AssistantSuggestion;
  surfaceId: string | null;
  view: EditorView;
  automaticallyPositioned: boolean;
  from: number;
  to: number;
  anchor: { x: number; y: number };
  position: { x: number; y: number };
};

export function SuggestionLayer({
  content,
  suggestions,
  activity,
  editorSurfaces,
  geometryVersion,
  onAccept,
  onDismiss,
  onMove,
  onCollapse,
  onManageAccess,
}: Props) {
  const [dragPositions, setDragPositions] = useState<Record<string, { x: number; y: number }>>({});

  useEffect(() => {
    function update() {
      setDragPositions((positions) => ({ ...positions }));
    }
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, []);

  const located = useMemo(() => {
    const surfaces = editorSurfaces();
    if (surfaces.length === 0) return [];
    const surfaceContents = surfaces.map((surface) => surface.view.state.doc.toString());
    const items: Pick<RenderedSuggestion, "suggestion" | "surfaceId" | "view" | "from" | "to">[] = [];
    for (const suggestion of suggestions.filter((candidate) => candidate.status === "open")) {
      const surfaceIndex = surfaces.findIndex((surface) => surface.id === suggestion.blockId);
      const anchoredFrom = suggestion.anchor && surfaceIndex >= 0
        ? locateReviewAnchor(surfaceContents[surfaceIndex], suggestion.quote, suggestion.anchor)
        : null;
      const location = suggestion.anchor
        ? (anchoredFrom === null ? null : { surfaceIndex, from: anchoredFrom })
        : locateQuoteInSurfaces(surfaceContents, suggestion.quote, suggestion.occurrence,
          surfaces.length === 1 ? suggestion.from : null);
      if (!location) continue;
      const surface = surfaces[location.surfaceIndex];
      if (!surface) continue;
      const { view } = surface;
      const { from } = location;
      const to = from + suggestion.quote.length;
      items.push({ suggestion, surfaceId: surface.id, view, from, to });
    }
    return items.sort((a, b) => a.view === b.view ? a.from - b.from :
      surfaces.findIndex(s => s.view === a.view) - surfaces.findIndex(s => s.view === b.view));
  }, [content, editorSurfaces, geometryVersion, suggestions]);

  const rendered = useMemo<RenderedSuggestion[]>(() => {
    const visible: RenderedSuggestion[] = [];
    for (const { suggestion, surfaceId, view, from, to } of located) {
      if (!rangeIntersectsViewport(view.visibleRanges, from, to)) continue;
      const coordinates = view.coordsAtPos(Math.min(from, view.state.doc.length));
      if (!coordinates) continue;
      const editorRect = view.dom.getBoundingClientRect();
      const visibleTop = Math.max(0, editorRect.top);
      const visibleBottom = Math.min(window.innerHeight, editorRect.bottom);
      if (coordinates.bottom < visibleTop || coordinates.top > visibleBottom) continue;
      const stored = dragPositions[suggestion.id] ?? suggestion.position;
      const position = stored ?? defaultPosition(editorRect, coordinates, suggestion.collapsed);
      visible.push({
        suggestion,
        surfaceId,
        view,
        automaticallyPositioned: stored === null,
        from,
        to,
        anchor: { x: coordinates.right, y: (coordinates.top + coordinates.bottom) / 2 },
        position: constrain(position, suggestion.collapsed),
      });
    }
    return resolveAutomaticCollisions(visible);
  }, [dragPositions, located]);

  function focus(item: Pick<RenderedSuggestion, "view" | "from" | "to" | "suggestion">) {
    if (item.suggestion.collapsed) onCollapse(item.suggestion, false);
    item.view.dispatch({
      selection: { anchor: item.from, head: item.to },
      effects: EditorView.scrollIntoView(item.from, { y: "center" }),
    });
    item.view.focus();
  }

  return (
    <div className="suggestion-layer" aria-label="Assistant suggestions">
      <ReviewStatus activity={activity} count={located.length} onView={() => focus(located[0])} />
      <svg className="suggestion-lines" aria-hidden="true">
        {rendered.map((item) => (
          <path
            key={item.suggestion.id}
            className={`suggestion-line suggestion-line--${item.suggestion.category}`}
            d={leaderPath(item.anchor, item.position, item.suggestion.collapsed)}
          />
        ))}
      </svg>
      {rendered.map((item) => (
        <SuggestionBubble
          key={item.suggestion.id}
          item={item}
          onFocus={() => focus(item)}
          onAccept={() => onAccept(item.suggestion, item.surfaceId, item.from, item.to)}
          onDismiss={() => onDismiss(item.suggestion)}
          onCollapse={() => onCollapse(item.suggestion, !item.suggestion.collapsed)}
          onManageAccess={onManageAccess}
          onDrag={(position) => setDragPositions((current) => ({
            ...current,
            [item.suggestion.id]: constrain(position, item.suggestion.collapsed),
          }))}
          onDragEnd={(position) => {
            const next = constrain(position, item.suggestion.collapsed);
            setDragPositions((current) => ({ ...current, [item.suggestion.id]: next }));
            onMove(item.suggestion, next);
          }}
        />
      ))}
    </div>
  );
}

function ReviewStatus({ activity, count, onView }: { activity: ReviewActivity | null; count: number; onView: () => void }) {
  const [expired, setExpired] = useState<string | null>(null);
  useEffect(() => {
    if (!activity) return;
    const remaining = Date.parse(activity.updatedAt) + 5 * 60_000 - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setExpired(activity.updatedAt), remaining);
    return () => window.clearTimeout(timer);
  }, [activity]);
  const recent = activity && activity.updatedAt !== expired && Date.now() - Date.parse(activity.updatedAt) < 5 * 60_000;
  return <div className="review-status" role="status">
    {recent && activity.posted === null ? "Reviewing…" :
      recent && activity.posted === 0 ? "Review complete. No new suggestions." : null}
    {count > 0 && <button onClick={onView}>{count} suggestion{count === 1 ? "" : "s"} · View first</button>}
  </div>;
}

function SuggestionBubble({
  item,
  onFocus,
  onAccept,
  onDismiss,
  onCollapse,
  onManageAccess,
  onDrag,
  onDragEnd,
}: {
  item: RenderedSuggestion;
  onFocus: () => void;
  onAccept: () => void;
  onDismiss: () => void;
  onCollapse: () => void;
  onManageAccess?: (connectionId: string) => void;
  onDrag: (position: { x: number; y: number }) => void;
  onDragEnd: (position: { x: number; y: number }) => void;
}) {
  const [drag, setDrag] = useState<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const [confirmDismiss, setConfirmDismiss] = useState(false);
  const { suggestion, position } = item;
  const { connectionId } = suggestion;

  useEffect(() => {
    setConfirmDismiss(false);
  }, [suggestion.collapsed, suggestion.id]);

  function pointerMove(event: React.PointerEvent) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    onDrag({
      x: drag.originX + event.clientX - drag.startX,
      y: drag.originY + event.clientY - drag.startY,
    });
  }

  function pointerUp(event: React.PointerEvent) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = {
      x: drag.originX + event.clientX - drag.startX,
      y: drag.originY + event.clientY - drag.startY,
    };
    setDrag(null);
    onDragEnd(next);
  }

  if (suggestion.collapsed) {
    const anchorSide = position.x > item.anchor.x ? "left" : "right";
    return (
      <button
        className={`suggestion-bubble suggestion-bubble--collapsed suggestion-bubble--${suggestion.category} suggestion-marker--points-${anchorSide}`}
        style={{ left: position.x, top: position.y }}
        onClick={onCollapse}
        aria-label={`Open ${suggestion.category} suggestion`}
      ><span /></button>
    );
  }

  return (
    <aside
      className={`suggestion-bubble suggestion-bubble--${suggestion.category}`}
      style={{ left: position.x, top: position.y }}
      onCopy={() => {
        const selection = window.getSelection()?.toString() ?? "";
        if (selection) rememberAiClipboard(selection, suggestion.id);
      }}
    >
      <header
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag({
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originX: position.x,
            originY: position.y,
          });
        }}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
      >
        {confirmDismiss ? (
          <div
            className="suggestion-dismiss-confirmation"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <span>Remove permanently?</span>
            <button onClick={() => setConfirmDismiss(false)}>Keep</button>
            <button className="suggestion-dismiss-confirm" onClick={onDismiss}>Remove</button>
          </div>
        ) : (
          <>
            <button className="suggestion-kind" onClick={onFocus}>{suggestion.category}</button>
            <div onPointerDown={(event) => event.stopPropagation()}>
              <button onClick={onCollapse} aria-label="Collapse suggestion"><Minus size={13} /></button>
              <button onClick={() => setConfirmDismiss(true)} aria-label="Remove suggestion permanently"><Trash2 size={12} /></button>
            </div>
          </>
        )}
      </header>
      <div className="suggestion-body">
        <button className="suggestion-quote" onClick={onFocus}>“{suggestion.quote}”</button>
        <p>{suggestion.explanation}</p>
        {connectionId && onManageAccess
          ? <button type="button" className="suggestion-reviewer" aria-label={`Manage draft access for ${suggestion.reviewer}`}
              title="Manage draft access" onClick={() => onManageAccess(connectionId)}>{suggestion.reviewer}</button>
          : <span className="suggestion-reviewer">{suggestion.reviewer}</span>}
        {suggestion.sourceUrl && <a className="suggestion-source" href={suggestion.sourceUrl} target="_blank" rel="noreferrer">Source</a>}
      </div>
      {suggestion.replacement !== null && (
        <footer>
          <span>{suggestion.replacement}</span>
          <button onClick={onAccept} aria-label={`Replace with ${suggestion.replacement}`}><Check size={14} /></button>
          <button onClick={() => setConfirmDismiss(true)} aria-label="Reject and remove replacement"><Trash2 size={13} /></button>
        </footer>
      )}
    </aside>
  );
}

export function rangeIntersectsViewport(
  visibleRanges: readonly { from: number; to: number }[],
  from: number,
  to: number,
): boolean {
  return visibleRanges.some((range) => from < range.to && to > range.from);
}

export function locateQuoteInSurfaces(
  contents: readonly string[],
  quote: string,
  occurrence: number,
  original: number | null,
): { surfaceIndex: number; from: number } | null {
  if (!quote || !Number.isInteger(occurrence) || occurrence < 1) return null;
  if (
    contents.length === 1 &&
    original !== null &&
    original >= 0 &&
    contents[0]?.slice(original, original + quote.length) === quote
  ) {
    return { surfaceIndex: 0, from: original };
  }
  let seen = 0;
  for (let surfaceIndex = 0; surfaceIndex < contents.length; surfaceIndex += 1) {
    const content = contents[surfaceIndex] ?? "";
    let from = 0;
    while (from <= content.length - quote.length) {
      const found = content.indexOf(quote, from);
      if (found < 0) break;
      seen += 1;
      if (seen === occurrence) return { surfaceIndex, from: found };
      from = found + quote.length;
    }
  }
  return null;
}

function defaultPosition(
  editor: DOMRect,
  anchor: { top: number; bottom: number },
  collapsed: boolean,
): { x: number; y: number } {
  const width = collapsed ? 26 : 232;
  return {
    x: Math.max(10, editor.left - width - 18),
    y: (anchor.top + anchor.bottom) / 2 - (collapsed ? 13 : 28),
  };
}

function resolveAutomaticCollisions(items: RenderedSuggestion[]): RenderedSuggestion[] {
  const automatic = items
    .filter((item) => item.automaticallyPositioned)
    .sort((left, right) => left.anchor.y - right.anchor.y);
  if (automatic.length < 2) return items;
  const positions = resolveSuggestionYs(
    automatic.map((item) => ({
      id: item.suggestion.id,
      desiredY: item.position.y,
      height: estimatedBubbleHeight(item.suggestion),
    })),
    window.innerHeight,
  );
  for (const item of automatic) {
    item.position = { ...item.position, y: positions[item.suggestion.id] ?? item.position.y };
  }
  return items;
}

export function resolveSuggestionYs(
  items: readonly { id: string; desiredY: number; height: number }[],
  viewportHeight: number,
): Record<string, number> {
  const gap = 10;
  const positioned = items.map((item) => ({ ...item, y: item.desiredY }));
  let previousBottom = 10;
  for (const item of positioned) {
    item.y = Math.max(item.y, previousBottom);
    previousBottom = item.y + item.height + gap;
  }

  const last = positioned.at(-1);
  if (!last) return {};
  const overflow = last.y + last.height + 10 - viewportHeight;
  if (overflow > 0) {
    last.y -= overflow;
    for (let index = positioned.length - 2; index >= 0; index -= 1) {
      const item = positioned[index]!;
      const next = positioned[index + 1]!;
      item.y = Math.min(item.y, next.y - item.height - gap);
    }
    const topOverflow = Math.max(0, 10 - positioned[0]!.y);
    if (topOverflow > 0) {
      for (const item of positioned) item.y += topOverflow;
    }
  }
  return Object.fromEntries(positioned.map((item) => [item.id, item.y]));
}

function estimatedBubbleHeight(suggestion: AssistantSuggestion): number {
  if (suggestion.collapsed) return 26;
  return suggestion.replacement === null ? 120 : 158;
}

function constrain(position: { x: number; y: number }, collapsed: boolean) {
  const width = collapsed ? 26 : 232;
  const height = collapsed ? 26 : 230;
  return {
    x: Math.round(Math.max(10, Math.min(window.innerWidth - width - 10, position.x))),
    y: Math.round(Math.max(10, Math.min(window.innerHeight - height - 10, position.y))),
  };
}

function leaderPath(
  anchor: { x: number; y: number },
  bubble: { x: number; y: number },
  collapsed: boolean,
): string {
  const bubbleWidth = collapsed ? 26 : 232;
  const anchorX = Math.round(anchor.x) + .5;
  const anchorY = Math.round(anchor.y) + .5;
  const targetX = Math.round(bubble.x > anchor.x ? bubble.x : bubble.x + bubbleWidth) + .5;
  const targetY = Math.round(bubble.y + (collapsed ? 13 : 28)) + .5;
  const middleX = Math.round(anchorX + (targetX - anchorX) / 2) + .5;
  return `M ${anchorX} ${anchorY} H ${middleX} V ${targetY} H ${targetX}`;
}
