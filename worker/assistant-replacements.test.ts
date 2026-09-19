import { describe, expect, it } from "vitest";
import { allowedAssistantReplacement, type ModelSuggestion } from "./assistant-contract";

function suggestion(overrides: Partial<ModelSuggestion>): ModelSuggestion {
  return {
    category: "style",
    quote: "very unique",
    occurrence: 1,
    explanation: "Choose a more precise modifier.",
    replacement: "distinctive",
    ...overrides,
  };
}

describe("assistant wording boundary", () => {
  it("allows a localized style suggestion of three words or fewer", () => {
    const candidate = suggestion({});
    expect(allowedAssistantReplacement(candidate, candidate.quote)).toBe("distinctive");
  });

  it("rejects changes spanning more than three original or replacement words", () => {
    expect(allowedAssistantReplacement(
      suggestion({ quote: "a very unique and interesting", replacement: "distinctive" }),
      "a very unique and interesting",
    )).toBeNull();
    expect(allowedAssistantReplacement(
      suggestion({ replacement: "specific and genuinely distinctive" }),
      "very unique",
    )).toBeNull();
  });

  it("rejects a complete-sentence replacement even when it is short", () => {
    expect(allowedAssistantReplacement(
      suggestion({ quote: "This was bad.", replacement: "This felt weak." }),
      "This was bad.",
    )).toBeNull();
  });
});
