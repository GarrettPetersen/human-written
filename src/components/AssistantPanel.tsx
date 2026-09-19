import { ArrowUp, Globe2, LoaderCircle, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { rememberAiClipboard } from "../lib/aiClipboard";
import type {
  AssistantEntitlement,
  AssistantMessage,
  AssistantSuggestion,
} from "../types";

type Props = {
  documentId: string;
  readOnly: boolean;
  getActiveContext: () => { from: number; to: number; blockId?: string } | null;
  beforeAsk: () => Promise<void>;
  onSuggestionsChange: (suggestions: AssistantSuggestion[]) => void;
};

export function AssistantPanel({
  documentId,
  readOnly,
  getActiveContext,
  beforeAsk,
  onSuggestionsChange,
}: Props) {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [suggestions, setSuggestions] = useState<AssistantSuggestion[]>([]);
  const [entitlement, setEntitlement] = useState<AssistantEntitlement | null>(null);
  const [prompt, setPrompt] = useState("");
  const [openAiSearch, setOpenAiSearch] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void api.assistant(documentId).then(
      (state) => {
        if (!active) return;
        setMessages(state.messages);
        setSuggestions(state.suggestions);
        setEntitlement(state.entitlement);
        onSuggestionsChange(state.suggestions);
        setError(null);
      },
      (reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load the assistant.");
      },
    ).finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [documentId, onSuggestionsChange]);

  useEffect(() => {
    if (!scroll.current) return;
    scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages, sending]);

  async function submit() {
    if (sending || readOnly) return;
    setSending(true);
    setError(null);
    try {
      await beforeAsk();
      const result = await api.askAssistant(documentId, {
        prompt,
        openAiSearch,
        activeContext: getActiveContext(),
      });
      setMessages((current) => [...current, result.userMessage, result.assistantMessage]);
      const nextSuggestions = [...suggestions, ...result.suggestions];
      setSuggestions(nextSuggestions);
      onSuggestionsChange(nextSuggestions);
      setEntitlement(result.entitlement);
      setPrompt("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The assistant could not respond.");
    } finally {
      setSending(false);
    }
  }

  async function billingAction() {
    setError(null);
    try {
      const result = entitlement?.plan === "pro"
        ? await api.billingPortal()
        : await api.checkout();
      window.location.assign(result.url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Billing could not be opened.");
    }
  }

  function copiedAssistantText() {
    const selection = window.getSelection()?.toString() ?? "";
    if (selection) rememberAiClipboard(selection);
  }

  const used = entitlement?.usage.usedAiUnits ?? 0;
  const limit = entitlement?.limits.monthlyAiUnits ?? 1;
  const percent = Math.min(100, Math.round((used / limit) * 100));
  const exhausted = used >= limit;
  const upgradeError = Boolean(error && (error.includes("allowance") || error.includes("Billing")));

  return (
    <section className="assistant-panel" aria-label="Writing assistant">
      <header className="assistant-panel__head">
        <span><Sparkles size={14} /> Assistant</span>
        {entitlement && <button className="assistant-plan" onClick={() => void billingAction()}>
          {entitlement.plan === "free" && percent >= 75 ? "Upgrade" : entitlement.planName} · {percent}%
        </button>}
      </header>

      <div className="assistant-conversation" ref={scroll}>
        {loading && <div className="assistant-empty"><LoaderCircle className="spin" size={17} /> Loading</div>}
        {!loading && messages.length === 0 && (
          <div className="assistant-empty">
            <p>Ask about clarity, structure, facts, or anything you’re working through.</p>
            <p>Send an empty prompt to review everything changed since the last editing pass.</p>
            <div className="assistant-starters">
              <button onClick={() => setPrompt("What seems unclear?")}>Find unclear spots</button>
              <button onClick={() => setPrompt("Stress-test my argument.")}>Stress-test argument</button>
              <button onClick={() => setPrompt("Fact-check my claims.")}>Fact-check claims</button>
            </div>
          </div>
        )}
        {messages.map((message) => (
          <article
            className={`assistant-message assistant-message--${message.role}`}
            key={message.id}
            onCopy={message.role === "assistant" ? copiedAssistantText : undefined}
          >
            <span>{message.role === "user" ? "You" : "Assistant"}</span>
            <p>{message.promptKind === "editing_pass" ? "Review my latest changes." : message.content}</p>
            {message.sources.length > 0 && <div className="assistant-sources">
              {message.sources.map((source) => (
                <a href={source.url} target="_blank" rel="noreferrer" key={source.url}>{source.title}</a>
              ))}
            </div>}
          </article>
        ))}
        {sending && <div className="assistant-thinking"><i /><i /><i /></div>}
      </div>

      {error && <div className="assistant-error" role="alert">
        <span>{error}</span>
        {upgradeError && entitlement?.plan === "free" && (
          <button onClick={() => void billingAction()}>Upgrade</button>
        )}
        {!upgradeError && <button onClick={() => void submit()} disabled={sending}>Try again</button>}
      </div>}

      {entitlement?.plan === "free" && percent >= 75 && (
        <div className={exhausted ? "assistant-limit assistant-limit--full" : "assistant-limit"}>
          <span>{exhausted
            ? "Your monthly AI allowance is used. Writing stays free."
            : `${100 - percent}% of this month's AI allowance remains.`}</span>
          <button onClick={() => void billingAction()}>Upgrade to Pro</button>
        </div>
      )}

      <div className="assistant-composer">
        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder={exhausted ? "Monthly allowance used" : "Ask, or send blank for an editing pass"}
          rows={2}
          disabled={sending || readOnly || exhausted}
          aria-label="Message the writing assistant"
        />
        <div>
          <button
            className={openAiSearch ? "assistant-tool assistant-tool--active" : "assistant-tool"}
            onClick={() => setOpenAiSearch((value) => !value)}
            aria-pressed={openAiSearch}
            title="Allow higher-cost OpenAI web search as a last resort. Wikipedia and Brave are automatic."
            disabled={sending || readOnly || exhausted}
          ><Globe2 size={15} /> Deep</button>
          <button
            className="assistant-send"
            onClick={() => void submit()}
            disabled={sending || readOnly || exhausted}
            aria-label="Send to assistant"
          >{sending ? <LoaderCircle className="spin" size={16} /> : <ArrowUp size={16} />}</button>
        </div>
      </div>
      {readOnly && <p className="assistant-readonly">Assistant passes are available to writers and editors.</p>}
    </section>
  );
}
