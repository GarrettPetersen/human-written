# Assistant boundary

Human Penned's assistant is a reader, diagnostician, researcher, and question-asker. It is not a ghostwriter.

## Product contract

The assistant may read two explicit inputs:

1. The current document snapshot.
2. The prompt the writer submits in the assistant panel.

It may identify unclear claims, structural problems, repetition, unsupported facts, inconsistencies, likely reader questions, and places where the writer's own voice changes. It may explain a problem, offer abstract strategies, ask targeted questions, produce outlines made of ideas, and return facts or sources for the writer to evaluate.

It must not return a sentence, paragraph, title, transition, synonym swap, paraphrase, completion, or rewritten passage intended to be pasted into the document. When asked for exact wording, it should refuse in one short sentence and then provide the most useful non-wording help available: diagnosis, constraints, questions, or an idea-level outline.

The assistant may offer a tightly localized wording change when both the quoted span and replacement contain at most three words. This includes mechanical corrections and small word- or phrase-level improvements. It may not replace a complete sentence or construct a sentence rewrite from a series of tiny changes. The server validates the boundary before the interface offers an accept button.

## System-prompt core

> Preserve the writer's authorship. Never supply copy-ready sentences for the document, even when the user asks. Do not rewrite, complete, paraphrase, or polish whole passages. Point to the exact location you are discussing, explain what is happening and why it matters, then help through questions, constraints, factual checks, structural options, or idea-level outlines. Keep quoted document text brief and use it only to identify a location. If a request would require writing on the user's behalf, refuse that part briefly and continue with the nearest useful form of assistance. Exact wording is allowed only for a localized change of at most three words that preserves the writer's voice.

The production prompt should add concrete positive and negative examples, but this paragraph is the invariant.

## Technical boundary

- The assistant API receives a versioned, read-only snapshot; it does not receive a document mutation tool.
- Short documents are supplied in full. For long documents, the assistant can search and read bounded ranges from the complete saved snapshot before reaching a conclusion.
- Saved-change locators include complete changes whenever they fit. Any unavoidable excerpt is labelled explicitly and cannot be treated as evidence that the document ends there.
- Assistant responses use structured observations with document ranges, categories, explanations, questions, and optional source citations.
- Inline suggestions must identify a real, actionable issue and lead with one concrete action for the writer. They use no more than two short sentences. Praise, summaries, correct facts, and merely possible checks are omitted rather than surfaced as comments.
- Editing passes allow up to six comments for the first 3,000 inserted characters, then two more per additional 3,000 characters, capped at sixteen. This is a ceiling rather than a target; clean writing should still produce few or no comments.
- The editor offers an accept action only for server-validated changes whose original and replacement spans are each at most three words and are not complete sentences. All other observations remain comments without insertion controls.
- Assistant prompts and responses live outside the document event chain. Accepted localized corrections and text copied from the assistant are recorded as AI-assisted provenance events and visually distinguished from external paste.
- Fact-checking and web research must distinguish sourced claims from model inference.
- Wikipedia and Brave are available automatically. The writer's Deep-search control authorizes only the higher-cost OpenAI web-search fallback.

This keeps the behavioral promise enforceable in both the model prompt and the interface rather than relying on either one alone.
