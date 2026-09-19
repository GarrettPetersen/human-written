import { afterEach, describe, expect, it, vi } from "vitest";
import {
  estimateAssistantCallUnits,
  runAssistantWithResearch,
} from "../../worker/research";
import { PLANS } from "../../worker/plans";
import type { AppEnv } from "../../worker/types";

describe("assistant allowance reservation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("accepts the exact initial reservation for a fresh free account", async () => {
    const instructions = "Help the writer without supplying replacement prose.";
    const input = [{ role: "user", content: "What part of this argument is unclear?" }];
    const reservationUnits = estimateAssistantCallUnits(
      PLANS.free,
      instructions,
      input,
      PLANS.free.maxOutputTokens,
      PLANS.free.assistantTokenUnitScale,
    );
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      id: "resp_test",
      status: "completed",
      output: [{
        type: "message",
        content: [{ type: "output_text", text: "No unclear passages found." }],
      }],
      usage: { input_tokens: 10, output_tokens: 5 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await runAssistantWithResearch({
      env: { OPENAI_API_KEY: "test-key" } as AppEnv,
      plan: PLANS.free,
      userId: "test-user",
      instructions,
      input,
      textFormat: { type: "text" },
      writerTask: input[0].content,
      reservationUnits,
      openAiWebEnabled: false,
      documentText: null,
      usage: { inputTokens: 0, outputTokens: 0, usedUnits: 0, webSearchCalls: 0, researchAttempts: [] },
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result.response.status).toBe("completed");
    expect(result.usage.usedUnits).toBe(40);
  });

  it("uses Sol for Pro editorial passes with low verbosity and normalized units", async () => {
    const instructions = "Return only short, actionable editorial comments.";
    const input = [{ role: "user", content: "Review this paragraph." }];
    const reservationUnits = estimateAssistantCallUnits(
      PLANS.pro,
      instructions,
      input,
      PLANS.pro.maxOutputTokens,
      PLANS.pro.assistantTokenUnitScale,
    );
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      id: "resp_pro",
      status: "completed",
      output: [{
        type: "message",
        content: [{ type: "output_text", text: "No clear action item." }],
      }],
      usage: { input_tokens: 100, output_tokens: 10 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await runAssistantWithResearch({
      env: { OPENAI_API_KEY: "test-key" } as AppEnv,
      plan: PLANS.pro,
      userId: "pro-user",
      instructions,
      input,
      textFormat: { type: "text" },
      writerTask: input[0].content,
      reservationUnits,
      openAiWebEnabled: false,
      documentText: null,
      usage: { inputTokens: 0, outputTokens: 0, usedUnits: 0, webSearchCalls: 0, researchAttempts: [] },
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string) as {
      model: string;
      text: { verbosity: string };
      reasoning: { effort: string };
    };
    expect(body).toMatchObject({
      model: "gpt-5.6-sol",
      text: { verbosity: "low" },
      reasoning: { effort: "low" },
    });
    expect(result.usage.usedUnits).toBe(400);
  });

  it("lets the assistant search a complete long document before answering", async () => {
    const documentText = `Opening.\n\n${"Filler paragraph. ".repeat(2_000)}\n\nThe decisive passage is here.`;
    const responses = [
      {
        id: "resp_search",
        status: "completed",
        output: [{
          type: "function_call",
          name: "search_document",
          call_id: "call_1",
          arguments: JSON.stringify({ query: "decisive passage" }),
        }],
        usage: { input_tokens: 40, output_tokens: 20 },
      },
      {
        id: "resp_answer",
        status: "completed",
        output: [{
          type: "message",
          content: [{ type: "output_text", text: "The passage is present." }],
        }],
        usage: { input_tokens: 60, output_tokens: 10 },
      },
    ];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(responses.shift()), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await runAssistantWithResearch({
      env: { OPENAI_API_KEY: "test-key" } as AppEnv,
      plan: PLANS.free,
      userId: "test-user",
      instructions: "Inspect the document before answering.",
      input: [{ role: "user", content: "Find the decisive passage." }],
      textFormat: { type: "text" },
      writerTask: "Find the decisive passage.",
      reservationUnits: PLANS.free.monthlyAiUnits,
      openAiWebEnabled: false,
      documentText,
      usage: { inputTokens: 0, outputTokens: 0, usedUnits: 0, webSearchCalls: 0, researchAttempts: [] },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(fetchMock.mock.calls[0][1]!.body as string) as {
      tools: Array<{ name: string }>;
    };
    expect(firstBody.tools.map((tool) => tool.name)).toEqual([
      "search_document",
      "read_document",
      "lookup_wikipedia",
    ]);
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1]!.body as string) as {
      input: Array<{ type?: string; output?: string }>;
    };
    expect(secondBody.input.at(-1)).toMatchObject({
      type: "function_call_output",
      output: expect.stringContaining("The decisive passage is here"),
    });
    expect(result.response.id).toBe("resp_answer");
  });

  it("offers Wikipedia and Brave automatically while withholding the OpenAI fallback", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      id: "resp_tools",
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "Done." }] }],
      usage: { input_tokens: 10, output_tokens: 5 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await runAssistantWithResearch({
      env: { OPENAI_API_KEY: "test-key", BRAVE_SEARCH_API_KEY: "brave-key" } as AppEnv,
      plan: PLANS.free,
      userId: "test-user",
      instructions: "Fact-check when needed.",
      input: [{ role: "user", content: "Review this." }],
      textFormat: { type: "text" },
      writerTask: "Review this.",
      reservationUnits: PLANS.free.monthlyAiUnits,
      openAiWebEnabled: false,
      documentText: null,
      usage: { inputTokens: 0, outputTokens: 0, usedUnits: 0, webSearchCalls: 0, researchAttempts: [] },
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string) as {
      tools: Array<{ name: string }>;
    };
    expect(body.tools.map((tool) => tool.name)).toEqual(["lookup_wikipedia", "search_general_web"]);
  });

  it("runs an automatically available Brave search through the cost gate", async () => {
    const openAiResponses = [
      {
        id: "resp_request_search",
        status: "completed",
        output: [{
          type: "function_call",
          name: "search_general_web",
          call_id: "call_brave",
          arguments: JSON.stringify({ query: "Fan Ye execution age", purpose: "Verify the stated age." }),
        }],
        usage: { input_tokens: 30, output_tokens: 10 },
      },
      {
        id: "resp_gate",
        status: "completed",
        output: [{
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify({ approved: true, reason: "The age is material." }) }],
        }],
        usage: { input_tokens: 20, output_tokens: 8 },
      },
      {
        id: "resp_final",
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: "The age is incorrect." }] }],
        usage: { input_tokens: 50, output_tokens: 10 },
      },
    ];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://api.search.brave.com/")) {
        return new Response(JSON.stringify({
          web: { results: [{ title: "Fan Ye", url: "https://example.com/fan-ye", description: "Fan Ye died aged 48." }] },
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify(openAiResponses.shift()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const usage = { inputTokens: 0, outputTokens: 0, usedUnits: 0, webSearchCalls: 0, researchAttempts: [] };

    const result = await runAssistantWithResearch({
      env: { OPENAI_API_KEY: "test-key", BRAVE_SEARCH_API_KEY: "brave-key" } as AppEnv,
      plan: PLANS.free,
      userId: "test-user",
      instructions: "Fact-check when needed.",
      input: [{ role: "user", content: "Fan Ye died aged 84." }],
      textFormat: { type: "text" },
      writerTask: "Fact-check this claim.",
      reservationUnits: PLANS.free.monthlyAiUnits,
      openAiWebEnabled: false,
      documentText: null,
      usage,
    });

    expect(result.response.id).toBe("resp_final");
    expect(usage.webSearchCalls).toBe(1);
    expect(usage.researchAttempts).toEqual([expect.objectContaining({ provider: "brave", status: "success" })]);
    expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith("https://api.search.brave.com/"))).toBe(true);
  });

  it("reports output-limit failures clearly without counting the failed attempt", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      id: "resp_incomplete",
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      output: [],
      usage: { input_tokens: 100, output_tokens: PLANS.free.maxOutputTokens },
    }), { status: 200, headers: { "content-type": "application/json" } })));
    const usage = { inputTokens: 0, outputTokens: 0, usedUnits: 0, webSearchCalls: 0, researchAttempts: [] };

    await expect(runAssistantWithResearch({
      env: { OPENAI_API_KEY: "test-key" } as AppEnv,
      plan: PLANS.free,
      userId: "test-user",
      instructions: "Review concisely.",
      input: [{ role: "user", content: "Review this." }],
      textFormat: { type: "text" },
      writerTask: "Review this.",
      reservationUnits: PLANS.free.monthlyAiUnits,
      openAiWebEnabled: false,
      documentText: null,
      usage,
    })).rejects.toThrow("used its response space before it finished");
    expect(usage).toEqual({ inputTokens: 0, outputTokens: 0, usedUnits: 0, webSearchCalls: 0, researchAttempts: [] });
  });
});
