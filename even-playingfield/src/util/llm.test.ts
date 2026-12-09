import { describe, expect, test } from "bun:test";

import { messageReasoning } from "./chat-session.ts";
import { LLMConfigSchema } from "./config-schema.ts";
import { LlmClient } from "./llm.ts";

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
        } finally {
            stub.restore();
        }
    });
});
