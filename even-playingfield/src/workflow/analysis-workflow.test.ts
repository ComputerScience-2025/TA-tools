import { describe, expect, test } from "bun:test";

import { CURRENT_CONFIG_VERSION, ConfigSchema } from "../util/config-schema.ts";
import { OutputViewer } from "../util/output-viewer.ts";
import { createZenFileSystem } from "../platform/web/zen-vfs.ts";
import { SessionStore } from "../util/session-store.ts";
import { messageReasoning, messageText } from "../util/chat-session.ts";
import { executeAnalysisWorkflow } from "./analysis-workflow.ts";
import type { CompletionClient, WorkflowDependencies } from "./index.ts";
import type { Config } from "../util/config-schema.ts";

type CapturedCall = {
    model: string;
    systemPrompt: string;
    content: { type: "text"; text: string }[];
};

/** Stands in for `LlmClient`: records the request, returns canned output. */
function createFakeClient(text = "## Review\n\nLooks fine."): { client: CompletionClient; calls: CapturedCall[] } {
    const calls: CapturedCall[] = [];
    const client: CompletionClient = {
        async generateCompletion(_log, _warn, model, systemPrompt, content) {
            calls.push({
                model,
                systemPrompt,
                content: content as { type: "text"; text: string }[],
            });
            return {
                text,
                model: "test/model-name",
                metrics: {
                    model,
                    provider: "test",
                    promptTokens: 10,
                    completionTokens: 5,
                    totalTokens: 15,
                    finishReason: "stop",
                    latencyMs: 1,
                    attempts: 1,
                },
                system: systemPrompt,
                requestMessages: [{ role: "user", content }],
                responseMessages: [{
                    role: "assistant",
                    content: [
                        { type: "reasoning", text: "reviewed the files" },
                        { type: "text", text },
                    ],
                }],
            };
        },
    };
    return { client, calls };
}

function buildConfig(): Config {
    return ConfigSchema.parse({
        version: CURRENT_CONFIG_VERSION,
        output_viewing: {
            mode: "webui",
            api_port: 0,
            webui_base_url: "https://example.test",
        },
        llm: {
            providers: { test: { sdk: "openai", endpoint: "", api_key: "test-key" } },
            models: {
                general_analysis: {
                    provider: "test",
                    model_name: "test-model",
                    seed: 42,
                },
            },
            prompt_replacement: { role: "a C# grader" },
        },
        analysis_workflows: [
            {
                slug: "analysis",
                model: "general_analysis",
                runs: 1,
                output_filename: "[slug]-[model]-[seed].epf.md",
                prompt: "You are an expert {{role}}.",
                input_files_searches: [
                    { file_glob: "*.cs", search_directory: "src", excluded_files: ["Helper.cs"] },
                ],
            },
        ],
    });
}

async function buildDeps(
    config: Config,
    client: CompletionClient,
): Promise<{ deps: WorkflowDependencies; fs: WorkflowDependencies["fs"]; captured: string[]; warnings: string[] }> {
    const mount = await createZenFileSystem({ persist: false, root: "/analysis-test" });
    const fs = mount.fs;
    await fs.writeText("src/Program.cs", "class Program {}");
    await fs.writeText("src/Helper.cs", "class Helper {}");
    await fs.writeText("src/readme.md", "not source");
    const captured: string[] = [];
    const warnings: string[] = [];
    const deps: WorkflowDependencies = {
        outputViewer: new OutputViewer(fs),
        config,
        llmClient: client,
        sessionStore: new SessionStore(fs, "/analysis-test/sessions"),
        fs,
        env: { get: () => undefined, set: () => {}, all: () => ({}) },
        shell: {
            available: false,
            run: async () => {
                throw new Error("shell should not be used by analysis workflows");
            },
        },
        logger: {
            log: (level, message, meta) => {
                const data = meta?.data === undefined ? "" : ` ${JSON.stringify(meta.data)}`;
                captured.push(`${level}: ${message}${data}`);
                if (level === "warn") {
                    warnings.push(message);
                }
            },
        },
    };
    return { deps, fs, captured, warnings };
}

describe("executeAnalysisWorkflow", () => {
    test("collects files, calls the model and writes the output file", async () => {
        const config = buildConfig();
        const { client, calls } = createFakeClient();
        const { deps, fs, captured } = await buildDeps(config, client);

        const result = await executeAnalysisWorkflow(config.analysis_workflows[0]!, 1, deps);

        expect(result.status).toBe("succeeded");
        expect(result.error).toBeUndefined();
        expect(result.completions).toHaveLength(1);

        // The workflow passes the configured prompt through untouched —
        // {{placeholder}} replacement happens inside LlmClient.
        expect(calls).toHaveLength(1);
        expect(calls[0]!.systemPrompt).toBe("You are an expert {{role}}.");
        expect(calls[0]!.model).toBe("general_analysis");

        // Only matching, non-excluded files are sent, with the language fence.
        const payload = calls[0]!.content.map((part) => part.text).join("\n");
        expect(payload).toContain("src/Program.cs");
        expect(payload).toContain("```csharp");
        expect(payload).not.toContain("Helper.cs");
        expect(payload).not.toContain("readme.md");

        // Output filename placeholders are resolved.
        const expectedName = "analysis-(test--model-name)-42.epf.md";
        expect(result.outputs?.[0]?.filename).toBe(expectedName);
        expect(await fs.readText(expectedName)).toBe("## Review\n\nLooks fine.");
        expect(deps.outputViewer.getFileList().map((file) => file.name)).toEqual([expectedName]);
        expect(captured.some((line) => line.includes("Excluded 1 files for search: *.cs in src") && line.includes("\"src/Helper.cs\""))).toBe(true);
        expect(captured.some((line) => line.includes("Excluding file:"))).toBe(false);
    });

    test("fails without calling the model when nothing matches", async () => {
        const config = buildConfig();
        const { client, calls } = createFakeClient();
        const { deps, captured } = await buildDeps(config, client);

        const workflow = { ...config.analysis_workflows[0]!, input_files_searches: [{ file_glob: "*.java", search_directory: "src", excluded_files: [] }] };
        const result = await executeAnalysisWorkflow(workflow, 1, deps);

        // The excluded list is printed even when empty, so a debug read can
        // tell "the filter matched nothing" from "the filter never ran".
        expect(captured.some((line) => line.includes("Excluded 0 files for search: *.java in src"))).toBe(true);
        expect(result.status).toBe("failed");
        expect(result.error).toBe("No files found for workflow, skipping... Searched: *.java in src");
        expect(calls).toHaveLength(0);
    });

    test("finds files for a single-alternative brace glob and a trailing-slash directory", async () => {
        // Reproduces the browser report: `*.{cs}` in `src/` was read as literal
        // text by picomatch and reported "No files found for workflow".
        const config = buildConfig();
        const { client, calls } = createFakeClient();
        const { deps } = await buildDeps(config, client);

        const workflow = {
            ...config.analysis_workflows[0]!,
            input_files_searches: [{ file_glob: "*.{cs}", search_directory: "src/", excluded_files: ["Helper.cs"] }],
        };
        const result = await executeAnalysisWorkflow(workflow, 1, deps);

        expect(result.status).toBe("succeeded");
        expect(result.error).toBeUndefined();
        const payload = calls[0]!.content.map((part) => part.text).join("\n");
        expect(payload).toContain("Program.cs");
        expect(payload).not.toContain("Helper.cs");
    });

    test("excludes files by glob against the search-relative path", async () => {
        // The reported shape: `*.cs` in a directory, excluding `*Test*.cs` /
        // `*test*.cs` files sitting in that same directory. Exclusions are
        // anchored like the include glob, so the nested test file stays.
        const config = buildConfig();
        const { client, calls } = createFakeClient();
        const { deps, fs, captured } = await buildDeps(config, client);
        await fs.writeText("src/ProgramTest.cs", "class ProgramTest {}");
        await fs.writeText("src/programtest.cs", "class programtest {}");
        await fs.writeText("src/nested/NestedTest.cs", "class NestedTest {}");

        const workflow = {
            ...config.analysis_workflows[0]!,
            input_files_searches: [{ file_glob: "**/*.cs", search_directory: "src", excluded_files: ["*Test*.cs", "*test*.cs"] }],
        };
        const result = await executeAnalysisWorkflow(workflow, 1, deps);

        expect(result.status).toBe("succeeded");
        const payload = calls[0]!.content.map((part) => part.text).join("\n");
        expect(payload).toContain("src/Program.cs");
        expect(payload).toContain("src/Helper.cs");
        expect(payload).toContain("src/nested/NestedTest.cs");
        expect(payload).not.toContain("ProgramTest.cs");
        expect(payload).not.toContain("programtest.cs");
        expect(captured.some((line) => line.includes("Excluded 2 files for search: **/*.cs in src") && line.includes("\"src/ProgramTest.cs\"") && line.includes("\"src/programtest.cs\""))).toBe(true);
    });

    test("excludes test files at any depth with a recursive glob", async () => {
        const config = buildConfig();
        const { client, calls } = createFakeClient();
        const { deps, fs, captured } = await buildDeps(config, client);
        await fs.writeText("src/ProgramTest.cs", "class ProgramTest {}");
        await fs.writeText("src/nested/NestedTest.cs", "class NestedTest {}");

        const workflow = {
            ...config.analysis_workflows[0]!,
            input_files_searches: [{ file_glob: "**/*.cs", search_directory: "src", excluded_files: ["**/*Test*.cs"] }],
        };
        const result = await executeAnalysisWorkflow(workflow, 1, deps);

        expect(result.status).toBe("succeeded");
        const payload = calls[0]!.content.map((part) => part.text).join("\n");
        expect(payload).toContain("src/Program.cs");
        expect(payload).not.toContain("ProgramTest.cs");
        expect(payload).not.toContain("NestedTest.cs");
        expect(captured.some((line) => line.includes("Excluded 2 files for search: **/*.cs in src") && line.includes("\"src/nested/NestedTest.cs\""))).toBe(true);
    });

    test("reports model failures as a failed run", async () => {
        const config = buildConfig();
        const failing: CompletionClient = {
            async generateCompletion() {
                throw new Error("provider exploded");
            },
        };
        const { deps } = await buildDeps(config, failing);

        const result = await executeAnalysisWorkflow(config.analysis_workflows[0]!, 1, deps);

        expect(result.status).toBe("failed");
        expect(result.error).toBe("provider exploded");
        expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    });

    test("records a chat session with the request, reply and reasoning", async () => {
        const config = buildConfig();
        const { client } = createFakeClient();
        const { deps } = await buildDeps(config, client);

        const result = await executeAnalysisWorkflow(config.analysis_workflows[0]!, 1, deps);

        expect(result.sessionId).toBeDefined();
        const sessions = await deps.sessionStore!.list();
        expect(sessions).toHaveLength(1);
        const session = sessions[0]!;
        expect(session.id).toBe(result.sessionId!);
        expect(session.origin).toBe("cli");
        expect(session.workspace).toBe("/analysis-test");
        expect(session.workflow.slug).toBe("analysis");
        expect(session.messages).toHaveLength(2);
        expect(session.meta[0]!.initial).toBe(true);
        expect(session.meta[0]!.files).toContain("src/Program.cs");
        expect(messageText(session.messages[1]!)).toContain("Looks fine");
        expect(messageReasoning(session.messages[1]!)).toBe("reviewed the files");
        expect(session.meta[1]!.metrics?.model).toBe("general_analysis");
        expect(session.outputs[0]!.filename).toBe(result.outputs[0]!.filename);
    });
});
