import { z } from "zod";

export enum OutputViewingModeEnum {
    Local = "local",
    WebUI = "webui",
}

export enum ProviderSDKEnum {
    OpenAI = "openai",
    /**
     * OpenAI's Responses API (`POST {endpoint}/responses`) against any
     * OpenAI-compatible endpoint. `OpenAI` above keeps using Chat Completions
     * for a custom endpoint, so this value is the explicit opt-in for
     * stateless Responses implementations such as OpenRouter.
     */
    OpenAIResponses = "openai-responses",
    Anthropic = "anthropic",
    Google = "google",
}

export const OutputViewingConfigSchema = z.object({
    mode: z.enum(OutputViewingModeEnum).default(OutputViewingModeEnum.WebUI),
    api_port: z.number().min(0).max(65535).default(0), // 0 means random available port
    webui_base_url: z.string().default("https://ta-tools-dashboard.vercel.app"),
});

export type OutputViewingConfig = z.infer<typeof OutputViewingConfigSchema>;

export const ProviderConfigSchema = z.object({
    sdk: z.enum(ProviderSDKEnum).default(ProviderSDKEnum.OpenAI),
    endpoint: z.string().default(""),
    // Intentionally required. We pass this explicitly to the Vercel AI SDK
    // so it does not fall back to OPENAI_API_KEY / ANTHROPIC_API_KEY / etc.
    api_key: z.string(),
    // Extra request headers, merged into every call to this provider. Needed by
    // browser targets: Anthropic refuses cross-origin requests without
    // "anthropic-dangerous-direct-browser-access: true".
    headers: z.record(z.string(), z.string()).default({}),
});

export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

export const ModelConfigSchema = z.object({
    provider: z.string().default("openrouter"),
    model_name: z.string().default(""),
    seed: z.number().default(() => Math.floor(Date.now() / 1000)),
    max_completion_tokens: z.number().min(1).default(20000),
    temperature: z.number().min(0).max(1).default(0.9),
    top_p: z.number().min(0).max(1).default(1),
    frequency_penalty: z.number().min(-2).max(2).default(0),
    presence_penalty: z.number().min(-2).max(2).default(0),
    // Free-form on purpose: the AI SDK maps the level to whatever the
    // selected model supports, so future level names (or levels a given
    // model does not offer) must not fail config loading here. Common
    // values are documented in the dashboard editor help.
    reasoning_effort: z.string().trim().toLowerCase().min(1).default("high"),
    max_retries: z.number().min(0).default(1),  // 0 for no retry
    retry_delay_ms: z.number().min(0).default(1000),
});

export type ModelConfig = z.infer<typeof ModelConfigSchema>;

export const LLMConfigSchema = z.object({
    providers: z.record(z.string(), ProviderConfigSchema),
    models: z.record(z.string(), ModelConfigSchema),
    prompt_replacement: z.record(z.string(), z.string()),
}).superRefine((data, ctx) => {
    for (const [modelName, model] of Object.entries(data.models)) {
        if (!data.providers[model.provider]) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Model "${modelName}" references unknown provider "${model.provider}"`,
                path: ["models", modelName, "provider"],
            });
        }
    }
});

export type LLMConfig = z.infer<typeof LLMConfigSchema>;

export const SessionsConfigSchema = z.object({
    /** Record a chat session (JSON in the home directory) for every analysis run. */
    enabled: z.boolean().default(true),
    /** Keep assistant reasoning parts so a continued chat can replay them. */
    retain_reasoning: z.boolean().default(true),
});

export type SessionsConfig = z.infer<typeof SessionsConfigSchema>;

export const FileSearchEntrySchema = z.object({
    file_glob: z.string().min(1),
    search_directory: z.string().default("."),
    excluded_files: z.array(z.string()).default([]),
});

export const BaseWorkflowEntrySchema = z.object({
    slug: z.string(),
    model: z.string().default("general_analysis"),
    runs: z.number().min(1).default(1),
    input_files_searches: z.array(FileSearchEntrySchema).default([]),
    output_filename: z.string().min(1),
});

export const AnalysisWorkflowEntrySchema = BaseWorkflowEntrySchema.extend({
    prompt: z.string(),
})

export type AnalysisWorkflow = z.infer<typeof AnalysisWorkflowEntrySchema>;

export enum LLMJudgeInputModeEnum {
    None = "NONE",
    Diff = "DIFF",
    Full = "FULL",
}
const LLMJudgeInputModeSchema = z.enum(LLMJudgeInputModeEnum);

const ExpectedOutputSchema = z.object({
    prefix_strip_string: z.string().min(0),
    postfix_strip_string: z.string().min(0),
    substring: z.string().min(0),
    llm_judge_input_mode: LLMJudgeInputModeSchema.default(LLMJudgeInputModeEnum.None),
    llm_judge_prompt: z.string().min(0),
});

export const TestCaseSchema = z.object({
    name: z.string(),
    work_directory: z.string().default("."),
    single_run_command: z.string(),
    single_run_expected_output: ExpectedOutputSchema,
    interactive_steps: z.array(z.object({
        input: z.string(),
        expected_output: ExpectedOutputSchema,
    })),
});

export const TestingWorkflowEntrySchema = BaseWorkflowEntrySchema.extend({
    setup_commands: z.array(z.string()).default([]),
    test_cases: z.array(TestCaseSchema).default([]),
    cleanup_commands: z.array(z.string()).default([]),
}).omit({
    input_files_searches: true,
});

export type TestingWorkflow = z.infer<typeof TestingWorkflowEntrySchema>;

/**
 * Current config schema version. Increment this whenever the schema changes
 * in a way that requires migration from the previous version, and register a
 * matching migration in `config-migrations.ts`.
 *
 * Version history:
 *   4 — last formally published version (commit 42e1e84d). Config files from
 *       this era carry no `version` field and are detected as v4.
 *   5 — current. Introduces `[llm.providers.*]`, model `provider` (replacing
 *       `sdk`), model `seed`, `reasoning_effort = "xhigh"`, and the top-level
 *       `version` field itself.
 */
export const CURRENT_CONFIG_VERSION = 5;

export type Config = z.infer<typeof ConfigSchema>;

export const ConfigSchema = z.object({
    version: z.number().int().default(CURRENT_CONFIG_VERSION),
    output_viewing: OutputViewingConfigSchema,
    llm: LLMConfigSchema,
    sessions: SessionsConfigSchema.default({ enabled: true, retain_reasoning: true }),
    analysis_workflows: z.array(AnalysisWorkflowEntrySchema).default([]),
    testing_workflows: z.array(TestingWorkflowEntrySchema).default([]),
}).superRefine((data, ctx) => {
    for (const [index, workflow] of data.analysis_workflows.entries()) {
        if (!data.llm.models[workflow.model]) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Analysis workflow references unknown model "${workflow.model}"`,
                path: ["analysis_workflows", index, "model"],
            });
        }
    }
    for (const [index, workflow] of data.testing_workflows.entries()) {
        if (!data.llm.models[workflow.model]) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Testing workflow references unknown model "${workflow.model}"`,
                path: ["testing_workflows", index, "model"],
            });
        }
    }
});
