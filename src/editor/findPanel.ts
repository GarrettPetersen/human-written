import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  selectMatches,
  setSearchQuery,
} from "@codemirror/search";
import { EditorSelection } from "@codemirror/state";
import { EditorView, runScopeHandlers, type Panel, type ViewUpdate } from "@codemirror/view";
import "./findPanel.css";

const countLimit = 10_000;
let openView: EditorView | null = null;

export const findPanel = search({
  top: true,
  createPanel: (view) => new FindPanel(view),
  scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: "center" }),
});

class FindPanel implements Panel {
  readonly top = true;
  readonly dom = element("div", "find-panel");
  private readonly field: HTMLInputElement;
  private readonly replacement = field("Replace with");
  private readonly matchCase = checkbox("Match case");
  private readonly wholeWords = checkbox("Whole words");
  private readonly regex = checkbox("Regular expression");
  private readonly status = element("span", "find-panel__status");
  private readonly matchActions: HTMLButtonElement[];
  private query: SearchQuery;
  private matches: Array<{ from: number; to: number }> = [];
  private countLimited = false;

  constructor(private readonly view: EditorView) {
    const scope = view.contentDOM.getAttribute("aria-label") === "𝕏 post" ? "post" : "document";
    this.field = field(`Find in ${scope}`);
    this.field.setAttribute("main-field", "true"); // CodeMirror uses this to refocus Find.
    this.dom.setAttribute("role", "search");
    this.dom.setAttribute("aria-label", `Find in ${scope}`);
    this.status.setAttribute("role", "status");
    this.status.setAttribute("aria-atomic", "true");

    const previous = iconButton("Previous match", "up", () => this.navigate(false));
    const next = iconButton("Next match", "down", () => this.navigate(true));
    const close = iconButton("Close find", "close", () => closeSearchPanel(view));
    const options = element("div", "find-panel__options");
    options.id = `find-options-${crypto.randomUUID()}`;
    options.hidden = true;
    const more = iconButton("Search options", "more", () => {
      options.hidden = !options.hidden;
      more.setAttribute("aria-expanded", String(!options.hidden));
    });
    more.setAttribute("aria-controls", options.id);
    more.setAttribute("aria-expanded", "false");

    const queryField = element("div", "find-panel__query");
    const magnifier = element("span", "find-panel__icon find-panel__icon--search");
    magnifier.setAttribute("aria-hidden", "true");
    append(queryField, magnifier, this.field);
    const bar = element("div", "find-panel__bar");
    append(bar, queryField, this.status, previous, next, more, close);

    const filters = element("div", "find-panel__filters");
    const select = textButton("Select all matches", () => selectMatches(view));
    append(filters, this.matchCase.label, this.wholeWords.label, this.regex.label, select);
    options.appendChild(filters);

    this.matchActions = [previous, next, select];
    if (!view.state.readOnly) {
      const replace = textButton("Replace", () => replaceNext(view));
      const all = textButton("Replace all", () => replaceAll(view));
      const row = element("div", "find-panel__replace");
      append(row, this.replacement, replace, all);
      options.appendChild(row);
      this.matchActions.push(replace, all);
      this.replacement.addEventListener("input", () => this.commit(false));
    }

    append(this.dom, bar, options);
    this.field.addEventListener("input", (event) => {
      if (!(event instanceof InputEvent && event.isComposing)) this.commit(true);
    });
    this.field.addEventListener("compositionend", () => this.commit(true));
    for (const option of [this.matchCase, this.wholeWords, this.regex]) {
      option.input.addEventListener("change", () => this.commit(true));
    }
    this.dom.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (runScopeHandlers(view, event, "search-panel")) {
        event.preventDefault();
      } else if (event.key === "Enter" && event.target === this.field) {
        event.preventDefault();
        this.navigate(!event.shiftKey);
      } else if (event.key === "Enter" && event.target === this.replacement && this.matches.length) {
        event.preventDefault();
        replaceNext(view);
      }
    });

    this.query = getSearchQuery(view.state);
    this.syncFields();
    this.updateMatches();
    this.updateStatus();
  }

  mount() {
    if (openView && openView !== this.view) closeSearchPanel(openView);
    openView = this.view;
    this.field.focus({ preventScroll: true });
    this.field.select();
  }

  destroy() {
    if (openView === this.view) openView = null;
  }

  update(update: ViewUpdate) {
    const query = getSearchQuery(update.state);
    const searchChanged = query.search !== this.query.search || query.regexp !== this.query.regexp ||
      query.caseSensitive !== this.query.caseSensitive || query.wholeWord !== this.query.wholeWord ||
      query.literal !== this.query.literal || query.test !== this.query.test;
    if (query !== this.query) {
      this.query = query;
      this.syncFields();
    }
    if (searchChanged || update.docChanged) this.updateMatches();
    if (searchChanged || update.docChanged || update.selectionSet) this.updateStatus();
  }

  private syncFields() {
    if (this.field.value !== this.query.search) this.field.value = this.query.search;
    if (this.replacement.value !== this.query.replace) this.replacement.value = this.query.replace;
    this.matchCase.input.checked = this.query.caseSensitive;
    this.wholeWords.input.checked = this.query.wholeWord;
    this.regex.input.checked = this.query.regexp;
  }

  private commit(reveal: boolean) {
    const query = new SearchQuery({
      search: this.field.value,
      replace: this.replacement.value,
      caseSensitive: this.matchCase.input.checked,
      wholeWord: this.wholeWords.input.checked,
      regexp: this.regex.input.checked,
      literal: this.query.literal,
    });
    if (query.eq(this.query)) return;
    this.view.dispatch({ effects: setSearchQuery.of(query) });
    if (!reveal || this.matches.length === 0) return;
    const selection = this.view.state.selection.main;
    const match = this.matches.find(({ from }) => from >= selection.from) ?? this.matches[0];
    if (selection.from === match.from && selection.to === match.to) return;
    const range = EditorSelection.range(match.from, match.to);
    this.view.dispatch({ selection: range, effects: EditorView.scrollIntoView(range), userEvent: "select.search" });
  }

  private navigate(forward: boolean) {
    if (!this.matches.length) return;
    const { selectionStart, selectionEnd } = this.field;
    (forward ? findNext : findPrevious)(this.view);
    this.field.setSelectionRange(selectionStart, selectionEnd);
  }

  private updateMatches() {
    this.matches = [];
    this.countLimited = false;
    if (!this.query.valid) return;
    const cursor = this.query.getCursor(this.view.state);
    for (let result = cursor.next(); !result.done; result = cursor.next()) {
      if (this.matches.length === countLimit) {
        this.countLimited = true;
        return;
      }
      this.matches.push(result.value);
    }
  }

  private updateStatus() {
    const total = this.matches.length;
    const invalid = !!this.query.search && !this.query.valid;
    this.field.setAttribute("aria-invalid", String(invalid));
    for (const button of this.matchActions) button.disabled = total === 0;
    const { from, to } = this.view.state.selection.main;
    const active = this.matches.findIndex((match) => match.from === from && match.to === to) + 1;
    let message = "";
    if (invalid) message = "Invalid regex";
    else if (this.query.search && !total) message = "No matches";
    else if (this.countLimited) message = `${countLimit.toLocaleString()}+ matches`;
    else if (active) message = `${active.toLocaleString()} of ${total.toLocaleString()}`;
    else if (total) message = `${total.toLocaleString()} ${total === 1 ? "match" : "matches"}`;
    if (this.status.textContent !== message) this.status.textContent = message;
  }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function append(parent: Node, ...children: Node[]) {
  for (const child of children) parent.appendChild(child);
}

function field(label: string) {
  const input = element("input", "find-panel__field");
  input.type = "text";
  input.placeholder = label;
  input.setAttribute("aria-label", label);
  input.setAttribute("autocapitalize", "off");
  input.autocomplete = "off";
  input.spellcheck = false;
  return input;
}

function checkbox(text: string) {
  const input = element("input");
  input.type = "checkbox";
  const label = element("label");
  append(label, input, document.createTextNode(text));
  return { input, label };
}

function textButton(label: string, action: () => void) {
  const button = element("button", "find-panel__text-button", label);
  button.type = "button";
  button.addEventListener("click", action);
  return button;
}

function iconButton(label: string, icon: string, action: () => void) {
  const button = element("button", "find-panel__icon-button");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  const mark = element("span", `find-panel__icon find-panel__icon--${icon}`);
  mark.setAttribute("aria-hidden", "true");
  button.appendChild(mark);
  button.addEventListener("click", action);
  return button;
}
