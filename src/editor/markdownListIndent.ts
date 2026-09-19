import { indentLess, indentMore } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import type { EditorState, StateCommand } from "@codemirror/state";
import type { KeyBinding } from "@codemirror/view";

const LIST_ITEM_NODE = "ListItem";

export const indentMarkdownListMore = listCommand(indentMore);
export const indentMarkdownListLess = listCommand(indentLess);

export const markdownListIndentKeymap: readonly KeyBinding[] = [{
  key: "Tab",
  run: indentMarkdownListMore,
  shift: indentMarkdownListLess,
}];

function listCommand(command: StateCommand): StateCommand {
  return (target) => {
    if (!selectionIsInsideList(target.state)) return false;
    return command(target);
  };
}

export function selectionIsInsideList(state: EditorState): boolean {
  const tree = syntaxTree(state);
  let foundWriting = false;
  for (const range of state.selection.ranges) {
    const lastPosition = range.to > range.from && state.doc.lineAt(range.to).from === range.to
      ? range.to - 1
      : range.to;
    const firstLine = state.doc.lineAt(range.from).number;
    const lastLine = state.doc.lineAt(Math.max(range.from, lastPosition)).number;
    for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber += 1) {
      const line = state.doc.line(lineNumber);
      const firstCharacter = line.text.search(/\S/u);
      if (firstCharacter < 0) continue;
      foundWriting = true;
      let node = tree.resolveInner(line.from + firstCharacter, 1);
      while (node && node.name !== LIST_ITEM_NODE) node = node.parent!;
      if (!node) return false;
    }
  }
  return foundWriting;
}
