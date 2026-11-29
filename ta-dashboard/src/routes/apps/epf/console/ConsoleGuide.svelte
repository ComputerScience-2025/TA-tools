<script lang="ts">
	import { commandHelp } from "$epf/command-handler.ts";

	import { epfSession } from "$lib/epf/session";

	const { configLoaded } = epfSession;

	/** Rendered from the same table the `help` command prints. */
	const commands = commandHelp("web");

	type Example = {
		/** Shown verbatim in a code span. */
		command: string;
		what: string;
	};

	const EXAMPLES: readonly Example[] = [
		{ command: "list", what: "Show every configured analysis and testing workflow slug." },
		{ command: "run", what: "Run all configured workflows." },
		{ command: "run P3-operator-overloading-checker-3", what: "Run one workflow by slug, exactly as `list` shows it." },
		{ command: "run checker-a checker-b", what: "Run several workflows; separate the slugs with spaces." },
		{ command: "clear P3-operator-overloading-checker-3", what: "Delete the output files that workflow produced." },
		{ command: "rerun P3-operator-overloading-checker-3", what: "Clear its outputs, then run it again." },
		{ command: "ls src --depth 2", what: "List the files a workflow searches, to check a glob or directory." }
	];

	const NOTES: readonly string[] = [
		"Arguments are split on whitespace, and quotes are not stripped: type the slug bare.",
		"Tab completes command names and the configured slugs.",
		"Runs stream into this log; their files appear in the Outputs tab.",
		"reload re-reads the configured source without restarting the session."
	];
</script>

<div class="content is-size-7">
	{#if !$configLoaded}
		<p class="notification is-warning is-light is-size-7 py-2 px-3 mb-3">
			No config is loaded in this tab yet. Load one from the Config tab (or a config file from the
			Source tab) before running anything.
		</p>
	{/if}

	<h4 class="title is-6 mb-2">Quick start</h4>
	<ol class="mb-4">
		<li>Load a config in the <strong>Config</strong> tab and confirm the tag in the header.</li>
		<li>Type <code>list</code> to see the workflow slugs this config defines.</li>
		<li>Type <code>run</code> for everything, or <code>run</code> plus one or more slugs.</li>
	</ol>

	<h4 class="title is-6 mb-2">Commands</h4>
	<div class="table-container mb-4">
		<table class="table is-fullwidth is-narrow is-size-7">
			<thead>
				<tr>
					<th>Command</th>
					<th>Arguments</th>
					<th>What it does</th>
				</tr>
			</thead>
			<tbody>
				{#each commands as entry (entry.names)}
					<tr>
						<td class="is-family-monospace">{entry.names}</td>
						<td class="is-family-monospace">{entry.args.length > 0 ? entry.args : "—"}</td>
						<td>{entry.summary}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<h4 class="title is-6 mb-2">Examples</h4>
	<table class="table is-fullwidth is-narrow is-size-7 mb-4">
		<tbody>
			{#each EXAMPLES as example (example.command)}
				<tr>
					<td class="is-family-monospace">{example.command}</td>
					<td>{example.what}</td>
				</tr>
			{/each}
		</tbody>
	</table>

	<h4 class="title is-6 mb-2">Good to know</h4>
	<ul class="mb-0">
		{#each NOTES as note (note)}
			<li>{note}</li>
		{/each}
	</ul>
</div>
