import { ArrowDown, ArrowUp, Check, Copy, Plus, Trash2 } from "lucide-react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { parseThread } from "../lib/thread";
import type { WritingCounts } from "../lib/writingCounts";
import { countXText } from "../lib/xText";
import type { PasteRange, ProvenanceEvent, ThreadBlock } from "../types";
import { WritingSurface, type WritingSurfaceHandle } from "./WritingSurface";

type Props = {
  documentId: string;
  initialContent: string;
  initialRanges: PasteRange[];
  showPaste: boolean;
  readOnly?: boolean;
  onChange: (content: string, ranges: PasteRange[], events: ProvenanceEvent[]) => void;
  onSelectionChange: (counts: WritingCounts | null) => void;
  onNotice: (message: string) => void;
  onGeometryChange?: () => void;
};

export type ThreadEditorHandle = {
  applyAiEdit: (edit: {
    blockId: string;
    from: number;
    to: number;
    expected: string;
    replacement: string;
    suggestionId: string;
  }) => boolean;
  focusStart: () => boolean;
  surfaces: () => Array<{ id: string; view: NonNullable<ReturnType<WritingSurfaceHandle["view"]>> }>;
};

export const ThreadEditor = forwardRef<ThreadEditorHandle, Props>(function ThreadEditor({
  documentId,
  initialContent,
  initialRanges,
  showPaste,
  readOnly = false,
  onChange,
  onSelectionChange,
  onNotice,
  onGeometryChange,
}, forwardedRef) {
  const [blocks, setBlocks] = useState(() => parseThread(initialContent));
  const [ranges, setRanges] = useState(initialRanges);
  const [copiedBlockId, setCopiedBlockId] = useState<string | null>(null);
  const copyResetTimer = useRef<number | null>(null);
  const surfaces = useRef(new Map<string, WritingSurfaceHandle>());

  useImperativeHandle(forwardedRef, () => ({
    applyAiEdit(edit) {
      return surfaces.current.get(edit.blockId)?.applyAiEdit(edit) ?? false;
    },
    focusStart() {
      const firstBlock = blocks[0];
      if (!firstBlock) throw new Error("A thread must contain at least one post.");
      return surfaces.current.get(firstBlock.id)?.focusRange(0, 0) ?? false;
    },
    surfaces() {
      return blocks.flatMap((block) => {
        const view = surfaces.current.get(block.id)?.view();
        return view ? [{ id: block.id, view }] : [];
      });
    },
  }), [blocks]);

  useEffect(() => () => {
    if (copyResetTimer.current !== null) window.clearTimeout(copyResetTimer.current);
  }, []);

  function commit(nextBlocks: ThreadBlock[], nextRanges: PasteRange[], events: ProvenanceEvent[]) {
    const content = JSON.stringify(nextBlocks);
    const enriched = events.map((event) => ({
      ...event,
      detail: { ...event.detail, threadContent: content },
    }));
    setBlocks(nextBlocks);
    setRanges(nextRanges);
    onChange(content, nextRanges, enriched);
  }

  function updateBlock(
    id: string,
    text: string,
    blockRanges: PasteRange[],
    events: ProvenanceEvent[],
  ) {
    const nextBlocks = blocks.map((block) => (block.id === id ? { ...block, text } : block));
    const nextRanges = [...ranges.filter((range) => range.blockId !== id), ...blockRanges];
    commit(nextBlocks, nextRanges, events);
  }

  function addBlock(afterId?: string) {
    const block = { id: crypto.randomUUID(), text: "" };
    const index = afterId ? blocks.findIndex((item) => item.id === afterId) + 1 : blocks.length;
    const next = [...blocks.slice(0, index), block, ...blocks.slice(index)];
    commit(next, ranges, [threadEvent("add", next)]);
  }

  function removeBlock(id: string) {
    if (blocks.length === 1) return;
    const next = blocks.filter((block) => block.id !== id);
    commit(next, ranges.filter((range) => range.blockId !== id), [threadEvent("remove", next)]);
  }

  function moveBlock(id: string, direction: -1 | 1) {
    const index = blocks.findIndex((block) => block.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= blocks.length) return;
    const next = [...blocks];
    [next[index], next[target]] = [next[target], next[index]];
    commit(next, ranges, [threadEvent("reorder", next)]);
  }

  async function copyBlock(block: ThreadBlock) {
    if (!block.text) return;
    if (!navigator.clipboard) {
      onNotice("Clipboard access is unavailable in this browser");
      return;
    }
    try {
      await navigator.clipboard.writeText(block.text);
      setCopiedBlockId(block.id);
      if (copyResetTimer.current !== null) window.clearTimeout(copyResetTimer.current);
      copyResetTimer.current = window.setTimeout(() => {
        setCopiedBlockId((current) => current === block.id ? null : current);
        copyResetTimer.current = null;
      }, 1800);
    } catch {
      onNotice("Could not copy this post");
    }
  }

  return (
    <section className={`thread-editor ${showPaste ? "show-paste" : "hide-paste"}`}>
      <div className="thread-editor__guide">
        <span>Each post is counted using 𝕏’s weighted rules.</span>
        <span>URLs count as 23.</span>
      </div>
      {blocks.map((block, index) => {
        const count = countXText(block.text);
        return (
          <article className={`thread-block ${count.valid ? "" : "thread-block--over"}`} key={block.id}>
            <div className="thread-block__rail">
              <span>{index + 1}</span>
              <i />
            </div>
            <div className="thread-block__main">
              <WritingSurface
                ref={(surface) => {
                  if (surface) surfaces.current.set(block.id, surface);
                  else surfaces.current.delete(block.id);
                }}
                documentId={documentId}
                initialValue={block.text}
                initialRanges={ranges.filter((range) => range.blockId === block.id)}
                blockId={block.id}
                variant="post"
                autoFocus={index === blocks.length - 1 && block.text === "" && blocks.length > 1}
                readOnly={readOnly}
                onChange={(text, blockRanges, events) => updateBlock(block.id, text, blockRanges, events)}
                onSelectionChange={onSelectionChange}
                onModEnter={() => addBlock(block.id)}
                onGeometryChange={onGeometryChange}
              />
              <footer className="thread-block__footer">
                <span className={count.valid ? "thread-count" : "thread-count thread-count--over"}>
                  {count.weightedLength}/280
                </span>
                {!readOnly && <div className="thread-block__actions">
                  <button
                    className={`thread-block__copy ${copiedBlockId === block.id ? "is-copied" : ""}`}
                    onClick={() => void copyBlock(block)}
                    disabled={!block.text}
                    aria-label={copiedBlockId === block.id ? `Post ${index + 1} copied` : `Copy post ${index + 1} to clipboard`}
                  >
                    {copiedBlockId === block.id ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedBlockId === block.id ? "Copied" : "Copy"}</span>
                  </button>
                  <button onClick={() => moveBlock(block.id, -1)} disabled={index === 0} aria-label={`Move post ${index + 1} up`}><ArrowUp size={15} /></button>
                  <button onClick={() => moveBlock(block.id, 1)} disabled={index === blocks.length - 1} aria-label={`Move post ${index + 1} down`}><ArrowDown size={15} /></button>
                  <button onClick={() => removeBlock(block.id)} disabled={blocks.length === 1} aria-label={`Delete post ${index + 1}`}><Trash2 size={15} /></button>
                </div>}
              </footer>
            </div>
          </article>
        );
      })}
      {!readOnly && <button className="thread-add" onClick={() => addBlock()}><Plus size={16} /> Add post <kbd>⌘↵</kbd></button>}
    </section>
  );
});

function threadEvent(action: string, blocks: ThreadBlock[]): ProvenanceEvent {
  return {
    id: crypto.randomUUID(),
    kind: "thread",
    at: new Date().toISOString(),
    detail: { action, threadContent: JSON.stringify(blocks) },
  };
}
