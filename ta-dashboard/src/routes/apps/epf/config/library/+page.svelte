<script lang="ts">
	import { goto } from "$app/navigation";

	import { basenamePath, joinPath } from "$epf/platform/path.ts";
	import { configRelativePathProblem } from "$epf/util/config-files.ts";
	import { toConfigSource } from "$epf/util/config-loader.ts";
	import { errorMessage } from "$epf/util/errors.ts";
	import { formatBytes } from "$epf/util/format.ts";

	import { configEditor } from "$lib/epf/config-editor.svelte.ts";
	import { downloadTextFile, readTextFile } from "$lib/epf/config-model.ts";
	import { configHref } from "$lib/epf/routes.ts";
	import { epfSession } from "$lib/epf/session.ts";

	import type { SavedS3Config } from "$epf/hosts/web-host.ts";

	let message = $state("");
	let error = $state("");
	let sourceInput = $state("");
	let renaming = $state<string | null>(null);
	let renameValue = $state("");
	let fileInput: HTMLInputElement;

	let uploading = $state<string | null>(null);
	let uploadKey = $state("");
	let uploadOverwrite = $state(true);
	let uploadForce = $state(false);
	let uploadError = $state("");
	let uploadResult = $state<SavedS3Config | null>(null);
	let uploadTestMessage = $state("");
	let uploadTestError = $state(false);
	let uploadTesting = $state(false);

	const openEditor = (): void => {
		void goto(configHref("editor"));
	};

	const { homeConfigs, defaultHomeConfig, activeWorkspace, busy, writeBlocked, envValues } = epfSession;
	const canWrite = $derived($writeBlocked === null);

	const s3Settings = $derived.by(() => {
		void $envValues;
		return epfSession.getS3Settings();
	});

	const homeDir = (): string => epfSession.getHomeDir();

	const loadedPath = $derived(configEditor.source?.kind === "path" ? configEditor.source.path : null);

	const resetFeedback = (): void => {
		message = "";
		error = "";
	};

	const fail = (err: unknown): void => {
		error = errorMessage(err);
	};

	const canReplaceEditor = (): boolean =>
		!configEditor.dirty || confirm("Discard the unsaved changes in the editor and open another config?");

	const openDocument = async (source: Parameters<typeof epfSession.openConfigDocument>[0]): Promise<void> => {
		if (!canReplaceEditor()) {
			return;
		}
		resetFeedback();
		if (configEditor.dirty) {
			await configEditor.clearDraft();
		}
		try {
			const document = await epfSession.openConfigDocument(source);
			configEditor.openDocument(document);
			openEditor();
		} catch (err) {
			fail(err);
			if (configEditor.dirty) {
				configEditor.scheduleAutosave();
			}
		}
	};

	const openLibrary = async (name: string): Promise<void> => {
		await openDocument({ kind: "path", path: joinPath(homeDir(), name) });
	};

	const openSource = async (): Promise<void> => {
		const value = sourceInput.trim();
		if (value.length === 0) {
			return;
		}
		await openDocument(toConfigSource(value));
	};

	const importFile = async (input: HTMLInputElement | undefined): Promise<void> => {
		if (input === undefined) {
			return;
		}
		if (input.files === null || input.files.length === 0) {
			input.value = "";
			return;
		}
		if (!canReplaceEditor()) {
			input.value = "";
			return;
		}
		resetFeedback();
		const file = input.files[0]!;
		if (configEditor.dirty) {
			await configEditor.clearDraft();
		}
		try {
			const text = await readTextFile(file);
			configEditor.openImported(text, file.name);
			message = `Imported ${file.name}. Review it and choose where to save it.`;
			openEditor();
		} catch (err) {
			fail(err);
			if (configEditor.dirty) {
				configEditor.scheduleAutosave();
			}
		} finally {
			input.value = "";
		}
	};

	const newConfig = async (): Promise<void> => {
		resetFeedback();
		if (configEditor.dirty && !confirm("Discard the unsaved changes in the editor?")) {
			return;
		}
		if (configEditor.dirty) {
			await configEditor.clearDraft();
		}
		try {
			await epfSession.deleteEditorDraft("new");
		} catch {
			// Starting a new document must not be blocked by draft cleanup.
		}
		configEditor.newDocument();
		openEditor();
	};

	const setDefault = async (name: string): Promise<void> => {
		resetFeedback();
		const wasDefault = $defaultHomeConfig === name;
		try {
			await epfSession.setDefaultHomeConfig(wasDefault ? null : name);
			message = wasDefault ? "Library default cleared." : `"${name}" is now the library default.`;
		} catch (err) {
			fail(err);
		}
	};

	const startRename = (name: string): void => {
		resetFeedback();
		if (configEditor.dirty && loadedPath === joinPath(homeDir(), name)) {
			error = "Save or discard your editor changes before renaming the open file.";
			return;
		}
		renaming = name;
		renameValue = name;
	};

	const commitRename = async (name: string): Promise<void> => {
		if (renaming === null) {
			return;
		}
		const target = renameValue.trim();
		if (target.length === 0 || target === name) {
			renaming = null;
			return;
		}
		const oldPath = joinPath(homeDir(), name);
		if (configEditor.dirty && loadedPath === oldPath) {
			error = "Save or discard your editor changes before renaming the open file.";
			return;
		}
		resetFeedback();
		try {
			const source = await epfSession.renameHomeConfig(name, target);
			if (loadedPath === oldPath) {
				configEditor.adoptSource(source, configEditor.sourceText);
			}
			renaming = null;
			message = `Renamed "${name}" to "${basenamePath(source.kind === "path" ? source.path : target)}".`;
		} catch (err) {
			fail(err);
		}
	};

	const duplicate = async (name: string): Promise<void> => {
		resetFeedback();
		try {
			const text = await epfSession.readHomeConfig(name);
			const dot = name.toLowerCase().endsWith(".toml") ? name.length - 5 : name.length;
			const base = `${name.slice(0, dot)}-copy`;
			const existing = new Set($homeConfigs.map((file) => file.name.toLowerCase()));
			let candidate = `${base}.toml`;
			let suffix = 2;
			while (existing.has(candidate.toLowerCase())) {
				candidate = `${base}-${suffix}.toml`;
				suffix += 1;
			}
			await epfSession.saveConfigToHome(text, candidate, { activate: false });
			message = `Duplicated as "${candidate}".`;
		} catch (err) {
			fail(err);
		}
	};

	const remove = async (name: string): Promise<void> => {
		if (!confirm(`Delete "${name}" from the config library?`)) {
			return;
		}
		resetFeedback();
		const path = joinPath(homeDir(), name);
		const wasOpen = loadedPath === path;
		try {
			await epfSession.deleteHomeConfig(name);
			if (wasOpen) {
				configEditor.source = null;
				configEditor.dirty = true;
				configEditor.lastDraftSavedAt = null;
				configEditor.draftNotice = null;
				configEditor.scheduleAutosave();
				message = `Deleted "${name}". The open editor still holds its contents; use Save as to keep them.`;
			} else {
				message = `Deleted "${name}".`;
			}
		} catch (err) {
			fail(err);
		}
	};

	const copyToWorkspace = async (name: string): Promise<void> => {
		const workspace = $activeWorkspace;
		if (workspace === null) {
			error = "There is no active workspace.";
			return;
		}
		if (!confirm(`Copy "${name}" into "${workspace.label}" as epf.toml? An existing epf.toml will be overwritten.`)) {
			return;
		}
		resetFeedback();
		try {
			const source = await epfSession.copyHomeConfigToWorkspace(name, "epf.toml", { overwrite: true });
			if (configEditor.source === null || configEditor.sourceKey === "new") {
				const document = await epfSession.openConfigDocument(source);
				configEditor.openDocument(document);
			}
			message = `Copied "${name}" into the active workspace.`;
		} catch (err) {
			fail(err);
		}
	};

	const download = async (name: string): Promise<void> => {
		resetFeedback();
		try {
			const text = await epfSession.readHomeConfig(name);
			downloadTextFile(name, text);
		} catch (err) {
			fail(err);
		}
	};

	const startUpload = (name: string): void => {
		resetFeedback();
		uploading = name;
		uploadKey = name;
		uploadOverwrite = true;
		uploadForce = false;
		uploadError = "";
		uploadResult = null;
		uploadTestMessage = "";
		uploadTestError = false;
	};

	const closeUpload = (): void => {
		uploading = null;
		uploadError = "";
		uploadResult = null;
		uploadTestMessage = "";
		uploadTestError = false;
	};

	const testUpload = async (): Promise<void> => {
		uploadTesting = true;
		uploadTestMessage = "";
		uploadTestError = false;
		try {
			const result = await epfSession.testS3Connection(uploadKey);
			uploadTestError = !result.ok;
			uploadTestMessage = result.ok
				? `Connected to ${result.bucket} using ${result.addressingStyle} addressing (key: ${result.key}).`
				: result.message;
		} catch (err) {
			uploadTestError = true;
			uploadTestMessage = errorMessage(err);
		} finally {
			uploadTesting = false;
		}
	};

	const upload = async (name: string): Promise<void> => {
		uploadError = "";
		uploadResult = null;
		if (!s3Settings.ok) {
			uploadError = s3Settings.message;
			return;
		}
		const problem = configRelativePathProblem(uploadKey);
		if (problem !== null) {
			uploadError = problem;
			return;
		}
		try {
			const text = await epfSession.readHomeConfig(name);
			uploadResult = await epfSession.saveConfigToS3(text, {
				key: uploadKey,
				overwrite: uploadOverwrite,
				force: uploadForce
			});
		} catch (err) {
			uploadError = errorMessage(err);
		}
	};

	const copyUploadLink = async (): Promise<void> => {
		const url = uploadResult?.publicURL ?? null;
		if (url === null) {
			return;
		}
		try {
			await navigator.clipboard.writeText(url);
			message = `Copied ${url}.`;
		} catch (err) {
			fail(err);
		}
	};
</script>

<div class="is-flex is-justify-content-space-between is-align-items-center mb-3">
	<div>
		<h3 class="subtitle is-6 mb-0">Config library</h3>
		<p class="help">Stored in this browser at <code>{homeDir() || "/epf/home"}</code>. It survives workspace cleanup.</p>
	</div>
	<div class="buttons mb-0">
		<button type="button" class="button is-small is-primary" onclick={() => void newConfig()} disabled={$busy || !canWrite}>New config</button>
		<button type="button" class="button is-small" onclick={() => fileInput.click()} disabled={$busy || !canWrite}>Import .toml</button>
	</div>
</div>
<input
	bind:this={fileInput}
	type="file"
	accept=".toml,text/plain"
	class="is-hidden"
	onchange={() => void importFile(fileInput)}
/>

{#if $homeConfigs.length === 0}
	<p class="is-size-7 has-text-grey">
		No library configs yet. Save a config here once and new workspaces can use it without a copy.
	</p>
{:else}
	<div class="table-container">
		<table class="table is-fullwidth is-narrow is-size-7 library-table">
			<thead>
				<tr>
					<th>File</th>
					<th>Size</th>
					<th>Modified</th>
					<th></th>
				</tr>
			</thead>
			<tbody>
				{#each $homeConfigs as file (file.name)}
					{@const isDefault = $defaultHomeConfig === file.name}
					<tr class={loadedPath === joinPath(homeDir(), file.name) ? "is-current" : ""}>
						<td>
							{#if renaming === file.name}
								<div class="field has-addons mb-0">
									<div class="control">
										<input
											class="input is-small"
											value={renameValue}
											oninput={(event) => (renameValue = event.currentTarget.value)}
											onkeydown={(event) => {
												if (event.key === "Enter") {
													void commitRename(file.name);
												} else if (event.key === "Escape") {
													renaming = null;
												}
											}}
										/>
									</div>
									<div class="control">
										<button type="button" class="button is-small is-primary" onclick={() => void commitRename(file.name)}>Save</button>
									</div>
									<div class="control">
										<button type="button" class="button is-small" onclick={() => (renaming = null)}>Cancel</button>
									</div>
								</div>
							{:else}
								<button type="button" class="button is-small is-ghost has-text-left" onclick={() => void openLibrary(file.name)}>
									{file.name}
								</button>
								{#if isDefault}
									<span class="tag is-small is-success is-light ml-2">default</span>
								{/if}
								{#if loadedPath === joinPath(homeDir(), file.name)}
									<span class="tag is-small is-info is-light ml-2">open</span>
								{/if}
							{/if}
						</td>
						<td>{formatBytes(file.size)}</td>
						<td>{new Date(file.mtimeMs).toLocaleString()}</td>
						<td class="has-text-right">
							<div class="buttons is-right mb-0">
								<button type="button" class="button is-small" onclick={() => void setDefault(file.name)} disabled={$busy || !canWrite}>
									{isDefault ? "Clear default" : "Set default"}
								</button>
								<button type="button" class="button is-small" onclick={() => startRename(file.name)}>Rename</button>
								<button type="button" class="button is-small" onclick={() => void duplicate(file.name)} disabled={$busy || !canWrite}>Duplicate</button>
								<button type="button" class="button is-small" onclick={() => void copyToWorkspace(file.name)} disabled={$busy || !canWrite}>Copy to workspace</button>
								<button type="button" class="button is-small" onclick={() => void download(file.name)}>Download</button>
								<button type="button" class="button is-small" onclick={() => startUpload(file.name)} disabled={$busy || !canWrite}>Upload to S3</button>
								<button type="button" class="button is-small is-danger is-light" onclick={() => void remove(file.name)} disabled={$busy || !canWrite}>Delete</button>
							</div>
						</td>
					</tr>
					{#if uploading === file.name}
						<tr>
							<td class="upload-cell" colspan="4">
								<article class="message is-info is-small mb-0">
									<div class="message-body">
										<p class="mb-2"><strong>Upload {file.name} to S3</strong> — the library copy stays the primary one.</p>
										{#if s3Settings.ok}
											<p class="help mb-2">
												Bucket <strong>{s3Settings.settings.bucket}</strong> at <code>{s3Settings.settings.endpoint}</code>.
												{#if s3Settings.settings.prefix.length > 0}
													Keys are stored under the prefix <code>{s3Settings.settings.prefix}</code>.
												{/if}
											</p>
											{#if configEditor.dirty && loadedPath === joinPath(homeDir(), file.name)}
												<p class="help has-text-warning mt-0 mb-2">
													The editor has unsaved changes to this file. Save them first if they should be uploaded; this
													uploads the saved library copy.
												</p>
											{/if}
											<div class="field mb-2">
												<label class="label is-small" for="upload-key">
													{s3Settings.settings.prefix.length > 0 ? "Object key (under prefix)" : "Object key"}
												</label>
												<div class="control">
													<input
														id="upload-key"
														class="input is-small"
														bind:value={uploadKey}
														onkeydown={(event) => {
															if (event.key === "Enter") {
																void upload(file.name);
															}
														}}
													/>
												</div>
											</div>
											<label class="checkbox is-size-7" for="upload-overwrite">
												<input id="upload-overwrite" type="checkbox" class="mr-2" bind:checked={uploadOverwrite} />
												Overwrite if it exists
											</label>
											{#if uploadOverwrite}
												<div class="mt-2">
													<label class="checkbox is-size-7" for="upload-force">
														<input id="upload-force" type="checkbox" class="mr-2" bind:checked={uploadForce} />
														Ignore the ETag check (force overwrite)
													</label>
													<p class="help is-danger">
														This can overwrite an edit another person saved after your last read. Use it only after
														checking the remote file.
													</p>
												</div>
											{/if}
											<p class="help mt-2">
												The config may contain API keys, so keep the bucket private unless a public config is intended.
												The bucket must allow CORS from this page for PUT and HEAD, allow the headers the AWS SDK
												sends (authorization, x-amz-*, amz-sdk-* and content-type), and expose the ETag response
												header. EPF reads the object's ETag with HEAD before writing. That check is optimistic,
												not atomic: an edit saved by someone else between the check and the write is not detected.
											</p>
											<div class="buttons mt-2 mb-0">
												<button
													type="button"
													class="button is-small is-primary"
													onclick={() => void upload(file.name)}
													disabled={$busy || !canWrite}
												>
													Upload
												</button>
												<button
													type="button"
													class="button is-small is-light"
													onclick={() => void testUpload()}
													disabled={uploadTesting || $busy}
												>
													{uploadTesting ? "Testing…" : "Test connection"}
												</button>
												<button type="button" class="button is-small" onclick={closeUpload}>Cancel</button>
											</div>
										{:else}
											<p class="help is-danger mt-0">{s3Settings.message}</p>
											<div class="buttons mt-2 mb-0">
												<a class="button is-small is-text" href={configHref("environment")}>
													Open Environment settings
												</a>
												<button type="button" class="button is-small" onclick={closeUpload}>Cancel</button>
											</div>
										{/if}
										{#if uploadResult !== null}
											<p class="help is-success mt-2">
												Saved to <code>s3://{uploadResult.bucket}/{uploadResult.key}</code>.
											</p>
											{#if uploadResult.publicURL !== null}
												<p class="help mt-1">
													Public URL:
													<a href={uploadResult.publicURL} target="_blank" rel="noreferrer">{uploadResult.publicURL}</a>
													<button type="button" class="button is-small is-text" onclick={() => void copyUploadLink()}>
														Copy link
													</button>
												</p>
											{:else}
												<p class="help mt-1">
													Set <code>EPF_S3_PUBLIC_BASE_URL</code> in Config → Environment to get a shareable link.
												</p>
											{/if}
										{/if}
										{#if uploadError.length > 0}
											<p class="help is-danger mt-2">{uploadError}</p>
										{/if}
										{#if uploadTestMessage.length > 0}
											<p class="help {uploadTestError ? "is-danger" : "is-success"} mt-2">{uploadTestMessage}</p>
										{/if}
									</div>
								</article>
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>
{/if}

<h3 class="subtitle is-6 mt-5">Open from path or URL</h3>
<div class="field has-addons">
	<div class="control is-expanded">
		<input
			class="input is-small"
			placeholder="https://…/epf.toml or /epf/workspaces/…/epf.toml"
			bind:value={sourceInput}
			onkeydown={(event) => {
				if (event.key === "Enter") {
					void openSource();
				}
			}}
		/>
	</div>
	<div class="control">
		<button type="button" class="button is-small" onclick={() => void openSource()} disabled={$busy}>Open</button>
	</div>
</div>
<p class="help">
	Opening reads the file for editing; it does not apply it until you press Apply or Save. A URL is fetched
	fresh every time it is opened, so an updated remote config is picked up here.
</p>

{#if message.length > 0}
	<article class="message is-success is-small">
		<div class="message-body">{message}</div>
	</article>
{/if}

{#if error.length > 0}
	<article class="message is-danger is-small">
		<div class="message-body">{error}</div>
	</article>
{/if}

<style>
	/* Bulma's `is-selected` paints the whole row with the primary colour, which
	   leaves the dark-theme buttons and the link-coloured file name on a bright
	   band. A tinted row adapts to both themes, like the Source page's workspace row. */
	tr.is-current td {
		background-color: color-mix(in srgb, var(--bulma-link) 12%, transparent);
		color: var(--bulma-text-strong);
	}

	tr.is-current .button.is-ghost {
		color: var(--bulma-link-text);
	}

	/* Keep the seven row actions on one line; the table container scrolls
	   sideways on a window too narrow for them instead of stacking buttons. */
	.library-table :is(th, td) {
		white-space: nowrap;
	}

	.library-table .buttons {
		flex-wrap: nowrap;
	}

	/* The upload panel is a form, so its help text and URLs must wrap. */
	.library-table td.upload-cell {
		white-space: normal;
	}
</style>
