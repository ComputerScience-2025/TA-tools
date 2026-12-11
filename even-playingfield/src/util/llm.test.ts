import { describe, expect, test } from "bun:test";

import type { ModelMessage } from "ai";

import { messageReasoning } from "./chat-session.ts";
import { LLMConfigSchema } from "./config-schema.ts";
import { LlmClient, normalizeResponsesEndpoint } from "./llm.ts";

const noop = (): void => {};

function createClient(): LlmClient {
    const llm = LLMConfigSchema.parse({
        providers: {
            compat: {
                sdk: "openai",
                endpoint: "https://compat.example/v1",
                api_key: "test-key",
                headers: {},
            },
        },
        models: {
            reasoner: {
                provider: "compat",
                model_name: "reasoner",
                seed: 42,
                max_retries: 0,
            },
        },
        prompt_replacement: {},
    });
    return new LlmClient(llm);
}

type CapturedRequest = {
    url: string;
    body: Record<string, unknown>;
};

function stubFetch(responder: (body: Record<string, unknown>) => Response): { requests: CapturedRequest[]; restore: () => void } {
    const original = globalThis.fetch;
    const requests: CapturedRequest[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        let url: string;
        if (typeof input === "string") {
            url = input;
        } else if (input instanceof URL) {
            url = input.href;
        } else {
            url = input.url;
        }
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        requests.push({ url, body });
        return responder(body);
    }) as typeof fetch;
    return {
        requests,
        restore: () => {
            globalThis.fetch = original;
        },
    };
}

function chunk(delta: Record<string, unknown>, finishReason: string | null = null): string {
    const payload = {
        id: "chatcmpl-1",
        object: "chat.completion.chunk",
        created: 1,
        model: "reasoner",
        choices: [{ index: 0, delta, finish_reason: finishReason }],
    };
    return `data: ${JSON.stringify(payload)}\n\n`;
}

function streamBody(): string {
    const usagePayload = {
        id: "chatcmpl-1",
        object: "chat.completion.chunk",
        created: 1,
        model: "reasoner",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    };
    return (
        chunk({ role: "assistant", reasoning_content: "Let me " }) +
        chunk({ reasoning_content: "think." }) +
        chunk({ content: "Answer" }) +
        chunk({ content: " done" }) +
        `data: ${JSON.stringify(usagePayload)}\n\n` +
        "data: [DONE]\n\n"
    );
}

describe("LlmClient with an OpenAI-compatible endpoint", () => {
    test("streams reasoning_content as reasoning deltas", async () => {
        const stub = stubFetch(() => new Response(streamBody(), { headers: { "content-type": "text/event-stream" } }));
        try {
            const events: string[] = [];
            const result = await createClient().chatStream(noop, noop, "reasoner", "Be brief.", [{ role: "user", content: "Hi" }], {
                onText: (delta) => events.push(`text:${delta}`),
                onReasoning: (delta) => events.push(`reasoning:${delta}`),
            });

            expect(events).toEqual(["reasoning:Let me ", "reasoning:think.", "text:Answer", "text: done"]);
            expect(result.status).toBe("succeeded");
            expect(result.reasoning).toBe("Let me think.");
            expect(result.text).toBe("Answer done");
            expect(result.metrics?.totalTokens).toBe(15);
            expect(result.responseMessages).toHaveLength(1);
            expect(messageReasoning(result.responseMessages[0]!)).toBe("Let me think.");

            expect(stub.requests).toHaveLength(1);
            expect(stub.requests[0]!.url).toBe("https://compat.example/v1/chat/completions");
            expect(stub.requests[0]!.body["stream_options"]).toEqual({ include_usage: true });
            expect(stub.requests[0]!.body["reasoning_effort"]).toBe("high");
        } finally {
            stub.restore();
        }
    });

    test("keeps reasoning_content from a non-streamed completion", async () => {
        const payload = {
            id: "chatcmpl-2",
            object: "chat.completion",
            created: 1,
            model: "reasoner",
            choices: [{
                index: 0,
                message: { role: "assistant", content: "Answer", reasoning_content: "Let me think." },
                finish_reason: "stop",
            }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        };
        const stub = stubFetch(() => new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } }));
        try {
            const result = await createClient().generateCompletion(noop, noop, "reasoner", "Be brief.", "Hi");

            expect(result.text).toBe("Answer");
            expect(result.responseMessages).toHaveLength(1);
            expect(messageReasoning(result.responseMessages[0]!)).toBe("Let me think.");
            expect(stub.requests).toHaveLength(1);
            expect(stub.requests[0]!.body["stream"]).toBeUndefined();
            expect(stub.requests[0]!.body["reasoning_effort"]).toBe("high");
        } finally {
            stub.restore();
        }
    });
});

function createResponsesClient(endpoint = "https://compat.example/v1"): LlmClient {
    const llm = LLMConfigSchema.parse({
        providers: {
            compat: {
                sdk: "openai-responses",
                endpoint,
                api_key: "test-key",
                headers: {},
            },
        },
        models: {
            reasoner: {
                provider: "compat",
                model_name: "meta/muse-ember-1.1:free",
                seed: 42,
                max_retries: 0,
            },
        },
        prompt_replacement: {},
    });
    return new LlmClient(llm);
}

function responsesCompletionBody(text = "Answer"): string {
    return JSON.stringify({
        id: "resp_1",
        object: "response",
        created_at: 1,
        model: "meta/muse-ember-1.1:free",
        status: "completed",
        output: [{
            id: "msg_1",
            type: "message",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text, annotations: [] }],
        }],
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
    });
}

function responsesStreamBody(): string {
    const events: Record<string, unknown>[] = [
        {
            type: "response.created",
            response: {
                id: "resp_1",
                object: "response",
                created_at: 1,
                model: "meta/muse-ember-1.1:free",
                status: "in_progress",
                output: [],
            },
        },
        {
            type: "response.output_item.added",
            output_index: 0,
            item: { id: "rs_1", type: "reasoning", status: "in_progress", summary: [], encrypted_content: null },
        },
        {
            type: "response.reasoning_summary_text.delta",
            item_id: "rs_1",
            summary_index: 0,
            delta: "Let me think.",
        },
        {
            type: "response.output_item.added",
            output_index: 1,
            item: { id: "msg_1", type: "message", role: "assistant", status: "in_progress", content: [] },
        },
        { type: "response.output_text.delta", item_id: "msg_1", output_index: 1, content_index: 0, delta: "Answer" },
        { type: "response.output_text.delta", item_id: "msg_1", output_index: 1, content_index: 0, delta: " done" },
        {
            type: "response.output_item.done",
            output_index: 1,
            item: {
                id: "msg_1",
                type: "message",
                role: "assistant",
                status: "completed",
                content: [{ type: "output_text", text: "Answer done", annotations: [] }],
            },
        },
        {
            type: "response.completed",
            response: {
                id: "resp_1",
                object: "response",
                created_at: 1,
                model: "meta/muse-ember-1.1:free",
                status: "completed",
                output: [],
                usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
            },
        },
    ];
    return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";
}

function inputItems(body: Record<string, unknown>): Record<string, unknown>[] {
    const input = body["input"];
    return Array.isArray(input) ? input as Record<string, unknown>[] : [];
}

describe("normalizeResponsesEndpoint", () => {
    test("accepts a base URL or the full documented endpoint", () => {
        expect(normalizeResponsesEndpoint("https://openrouter.ai/api/v1")).toBe("https://openrouter.ai/api/v1");
        expect(normalizeResponsesEndpoint("https://openrouter.ai/api/v1/")).toBe("https://openrouter.ai/api/v1");
        expect(normalizeResponsesEndpoint("https://openrouter.ai/api/v1/responses")).toBe("https://openrouter.ai/api/v1");
        expect(normalizeResponsesEndpoint("")).toBe("");
    });
});

describe("LlmClient with a Responses API endpoint", () => {
    test("sends a stateless responses completion with forced reasoning", async () => {
        const stub = stubFetch(() => new Response(responsesCompletionBody(), {
            headers: { "content-type": "application/json" },
        }));
        try {
            const result = await createResponsesClient().generateCompletion(noop, noop, "reasoner", "Be brief.", "Hi");

            expect(result.text).toBe("Answer");
            expect(result.metrics.totalTokens).toBe(15);
            expect(result.responseMessages).toHaveLength(1);

            expect(stub.requests).toHaveLength(1);
            const request = stub.requests[0]!;
            expect(request.url).toBe("https://compat.example/v1/responses");
            expect(request.body["store"]).toBe(false);
            expect(request.body["reasoning"]).toEqual({ effort: "high", summary: "auto" });
            expect(request.body["temperature"]).toBeUndefined();
            expect(inputItems(request.body)).toEqual([
                { role: "developer", content: "Be brief." },
                { role: "user", content: [{ type: "input_text", text: "Hi" }] },
            ]);
        } finally {
            stub.restore();
        }
    });

    test("streams output text and reasoning summary deltas", async () => {
        const stub = stubFetch(() => new Response(responsesStreamBody(), {
            headers: { "content-type": "text/event-stream" },
        }));
        try {
            const events: string[] = [];
            const result = await createResponsesClient().chatStream(
                noop,
                noop,
                "reasoner",
                "Be brief.",
                [{ role: "user", content: "Hi" }],
                {
                    onText: (delta) => events.push(`text:${delta}`),
                    onReasoning: (delta) => events.push(`reasoning:${delta}`),
                },
            );

            expect(events).toEqual(["reasoning:Let me think.", "text:Answer", "text: done"]);
            expect(result.status).toBe("succeeded");
            expect(result.text).toBe("Answer done");
            expect(result.reasoning).toBe("Let me think.");
            expect(result.metrics?.totalTokens).toBe(15);
            expect(stub.requests[0]!.body["store"]).toBe(false);
        } finally {
            stub.restore();
        }
    });

    test("replays assistant items by value without item references", async () => {
        const stub = stubFetch(() => new Response(responsesCompletionBody(), {
            headers: { "content-type": "application/json" },
        }));
        try {
            const messages: ModelMessage[] = [
                { role: "user", content: "Hi" },
                {
                    role: "assistant",
                    content: [{
                        type: "text",
                        text: "Hello",
                        providerOptions: { openai: { itemId: "msg_real" } },
                    }],
                },
                { role: "user", content: "Continue" },
            ];
            await createResponsesClient().chatStream(noop, noop, "reasoner", "Be brief.", messages);

            // With `store: false` the provider replays the complete item
            // instead of a reference into server-side storage.
            const items = inputItems(stub.requests[0]!.body);
            expect(items.some((item) => item["type"] === "item_reference")).toBe(false);
            const assistant = items.find((item) => item["role"] === "assistant");
            expect(assistant?.["content"]).toBe("Hello");
        } finally {
            stub.restore();
        }
    });

    test("accepts the documented full responses URL", async () => {
        const stub = stubFetch(() => new Response(responsesCompletionBody(), {
            headers: { "content-type": "application/json" },
        }));
        try {
            await createResponsesClient("https://compat.example/v1/responses")
                .generateCompletion(noop, noop, "reasoner", "Be brief.", "Hi");
            expect(stub.requests[0]!.url).toBe("https://compat.example/v1/responses");
        } finally {
            stub.restore();
        }
    });
});

function createCustomClient(options: { sdk?: string; endpoint?: string; modelName?: string; effort?: string }): LlmClient {
    const llm = LLMConfigSchema.parse({
        providers: {
            compat: {
                sdk: options.sdk ?? "openai",
                endpoint: options.endpoint ?? "https://compat.example/v1",
                api_key: "test-key",
                headers: {},
            },
        },
        models: {
            reasoner: {
                provider: "compat",
                model_name: options.modelName ?? "reasoner",
                seed: 42,
                max_retries: 0,
                ...(options.effort ? { reasoning_effort: options.effort } : {}),
            },
        },
        prompt_replacement: {},
    });
    return new LlmClient(llm);
}

function chatCompletionBody(): string {
    return JSON.stringify({
        id: "chatcmpl-9",
        object: "chat.completion",
        created: 1,
        model: "reasoner",
        choices: [{
            index: 0,
            message: { role: "assistant", content: "Answer", reasoning_content: "Let me think." },
            finish_reason: "stop",
        }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });
}

describe("LlmClient reasoning effort dialects", () => {
    test("passes \"max\" verbatim to a custom Chat endpoint", async () => {
        const stub = stubFetch(() => new Response(chatCompletionBody(), { headers: { "content-type": "application/json" } }));
        try {
            const client = createCustomClient({ modelName: "z-ai/glm-5.3-flash", effort: "max" });
            await client.generateCompletion(noop, noop, "reasoner", "Be brief.", "Hi");

            expect(stub.requests).toHaveLength(1);
            expect(stub.requests[0]!.url).toBe("https://compat.example/v1/chat/completions");
            expect(stub.requests[0]!.body["reasoning_effort"]).toBe("max");
        } finally {
            stub.restore();
        }
    });

    test("maps \"max\" to the closest supported level on the official Responses path", async () => {
        const stub = stubFetch(() => new Response(responsesCompletionBody(), {
            headers: { "content-type": "application/json" },
        }));
        try {
            const warns: string[] = [];
            const client = createCustomClient({ endpoint: "", modelName: "gpt-5", effort: "max" });
            await client.generateCompletion(noop, (message) => warns.push(message), "reasoner", "Be brief.", "Hi");

            expect(stub.requests[0]!.url).toBe("https://api.openai.com/v1/responses");
            // gpt-5 does not offer "max"; the SDK rounds down and warns
            // instead of EPF policing or silently dropping the level.
            expect((stub.requests[0]!.body["reasoning"] as { effort?: string })?.effort).toBe("high");
            expect(warns.join("\n")).toContain("mapped to effort");
        } finally {
            stub.restore();
        }
    });

    test("forces \"max\" for a GPT-6 model on an empty-endpoint Responses provider", async () => {
        const stub = stubFetch(() => new Response(responsesCompletionBody(), {
            headers: { "content-type": "application/json" },
        }));
        try {
            // The pinned SDK's model-id detection does not recognize gpt-6*
            // ids, so only the forced-reasoning dialect sends the effort.
            const client = createCustomClient({ sdk: "openai-responses", endpoint: "", modelName: "gpt-6-astra", effort: "max" });
            await client.generateCompletion(noop, noop, "reasoner", "Be brief.", "Hi");

            expect(stub.requests[0]!.body["reasoning"]).toEqual({ effort: "max", summary: "auto" });
            expect(stub.requests[0]!.body["temperature"]).toBeUndefined();
        } finally {
            stub.restore();
        }
    });

    test("forces reasoning for an unrecognized slug on an empty-endpoint Responses provider", async () => {
        const stub = stubFetch(() => new Response(responsesCompletionBody(), {
            headers: { "content-type": "application/json" },
        }));
        try {
            const client = createCustomClient({ sdk: "openai-responses", endpoint: "", modelName: "meta/muse-ember-1.1:free", effort: "high" });
            await client.generateCompletion(noop, noop, "reasoner", "Be brief.", "Hi");

            expect(stub.requests[0]!.body["reasoning"]).toEqual({ effort: "high", summary: "auto" });
            expect(stub.requests[0]!.body["store"]).toBe(false);
        } finally {
            stub.restore();
        }
    });

    test("delegates model detection to the SDK on the official OpenAI path", async () => {
        const stub = stubFetch(() => new Response(responsesCompletionBody(), {
            headers: { "content-type": "application/json" },
        }));
        try {
            // An unrecognized slug on the empty-endpoint official path is
            // treated as a non-reasoning model by the SDK: no reasoning
            // field is sent and sampling parameters are kept. The forced
            // Responses dialect above is the opt-in that overrides this.
            const client = createCustomClient({ endpoint: "", modelName: "meta/muse-ember-1.1:free", effort: "high" });
            await client.generateCompletion(noop, noop, "reasoner", "Be brief.", "Hi");

            expect(stub.requests[0]!.body["reasoning"]).toBeUndefined();
            expect(stub.requests[0]!.body["temperature"]).toBe(0.9);
        } finally {
            stub.restore();
        }
    });

    test("maps \"max\" to a thinking budget for Anthropic", async () => {
        const payload = JSON.stringify({
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "claude-sonnet-4-5",
            content: [{ type: "text", text: "Answer" }],
            stop_reason: "end_turn",
            usage: { input_tokens: 10, output_tokens: 5 },
        });
        const stub = stubFetch(() => new Response(payload, { headers: { "content-type": "application/json" } }));
        try {
            const client = createCustomClient({ sdk: "anthropic", endpoint: "", modelName: "claude-sonnet-4-5", effort: "max" });
            await client.generateCompletion(noop, noop, "reasoner", "Be brief.", "Hi");

            const thinking = stub.requests[0]!.body["thinking"] as { type?: string; budget_tokens?: number };
            expect(thinking.type).toBe("enabled");
            expect(typeof thinking.budget_tokens).toBe("number");
            expect(thinking.budget_tokens!).toBeGreaterThan(0);
        } finally {
            stub.restore();
        }
    });

    test("maps \"max\" for Google instead of rejecting it", async () => {
        const payload = JSON.stringify({
            candidates: [{ content: { role: "model", parts: [{ text: "Answer" }] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
        });
        const stub = stubFetch(() => new Response(payload, { headers: { "content-type": "application/json" } }));
        try {
            const client = createCustomClient({ sdk: "google", endpoint: "", modelName: "gemini-2.5-pro", effort: "max" });
            const result = await client.generateCompletion(noop, noop, "reasoner", "Be brief.", "Hi");

            expect(result.text).toBe("Answer");
            const generationConfig = stub.requests[0]!.body["generationConfig"] as { thinkingConfig?: { thinkingBudget?: number; thinkingLevel?: string } };
            const mapped = generationConfig.thinkingConfig?.thinkingBudget ?? generationConfig.thinkingConfig?.thinkingLevel;
            expect(mapped).toBeDefined();
        } finally {
            stub.restore();
        }
    });
});
