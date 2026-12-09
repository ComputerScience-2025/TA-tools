<script lang="ts">
	import { onDestroy, untrack } from "svelte";

	import { configSearch } from "$lib/epf/config-search.svelte.ts";
	import {
		clearConfigFieldHighlight,
		highlightConfigField
	} from "$lib/epf/config-reveal.ts";
	import { isFindShortcut, isReplaceShortcut } from "$lib/epf/shortcuts.ts";

	let bar = $state<HTMLElement | null>(null);
	let queryInput = $state<HTMLInputElement | null>(null);

	const countLabel = $derived.by(() => {
		if (configSearch.query.length === 0) {
			return "";
		}
		if (configSearch.total === 0) {
			return "No matches";
		}
		return `${configSearch.activeIndex + 1} / ${configSearch.total}`;
	});

	const revealActive = (): void => {
		const match = configSearch.activeMatch;
		if (match === null) {
			clearConfigFieldHighlight();
			return;
		}
		highlightConfigField(match.path);
	};

	const handleQueryInput = (event: Event): void => {
		configSearch.setQuery((event.currentTarget as HTMLInputElement).value);
		revealActive();
	};

	const handleReplacementInput = (event: Event): void => {
		configSearch.setReplacement((event.currentTarget as HTMLInputElement).value);
	};

	const step = (offset: -1 | 1): void => {
		configSearch.step(offset);
		revealActive();
	};

	const replaceActive = (): void => {
		configSearch.replaceActive();
		revealActive();
	};

	const replaceAll = (): void => {
		configSearch.replaceAll();
		revealActive();
	};

	const close = (): void => {
		configSearch.close();
		clearConfigFieldHighlight();
	};

	const handleQueryKeydown = (event: KeyboardEvent): void => {
		if (event.key === "Enter") {
			event.preventDefault();
			step(event.shiftKey ? -1 : 1);
			return;
		}
		if (event.key === "Escape") {
			event.preventDefault();
			close();
		}
	};

	const handleReplacementKeydown = (event: KeyboardEvent): void => {
		if (event.key === "Enter") {
			event.preventDefault();
			replaceActive();
			return;
		}
		if (event.key === "Escape") {
			event.preventDefault();
			close();
		}
	};

	const handleShortcut = (event: KeyboardEvent): void => {
		if (isFindShortcut(event)) {
			event.preventDefault();
			configSearch.openFind(false);
			return;
		}
		if (isReplaceShortcut(event)) {
			event.preventDefault();
			configSearch.openFind(true);
			return;
		}
		if (!configSearch.open) {
			return;
		}
		if (event.key === "F3") {
			event.preventDefault();
			step(event.shiftKey ? -1 : 1);
			return;
		}
		if (event.key === "Escape" && event.target instanceof Node && bar?.contains(event.target) === true) {
			event.preventDefault();
			close();
		}
	};

	$effect(() => {
		void configSearch.focusToken;
		if (!configSearch.open) {
			return;
		}
		queryInput?.focus();
		queryInput?.select();
		// Reveal the first match without subscribing to document edits, which
		// would re-scroll the page on every keystroke in a field.
		untrack(revealActive);
	});

	onDestroy(clearConfigFieldHighlight);
</script>

<svelte:window onkeydown={handleShortcut} />

{#if configSearch.open}
	<div class="config-find box" bind:this={bar} role="search" aria-label="Find in config">
		<div class="find-row">
			<input
				bind:this={queryInput}
				class="input is-small find-text"
				type="text"
				placeholder="Find"
				aria-label="Find text in the config"
				autocomplete="off"
				spellcheck="false"
				value={configSearch.query}
				oninput={handleQueryInput}
				onkeydown={handleQueryKeydown}
			/>
			<span class="find-count is-size-7" aria-live="polite">{countLabel}</span>
			<div class="buttons has-addons mb-0">
				<button
					type="button"
					class="button is-small"
					title="Previous match (Shift+Enter)"
					aria-label="Previous match"
					disabled={configSearch.total === 0}
					onclick={() => step(-1)}
				>↑</button>
				<button
					type="button"
					class="button is-small"
					title="Next match (Enter)"
					aria-label="Next match"
					disabled={configSearch.total === 0}
					onclick={() => step(1)}
				>↓</button>
				<button
					type="button"
					class={"button is-small" + (configSearch.replaceOpen ? " is-primary" : "")}
					title="Show or hide the replace field"
					aria-expanded={configSearch.replaceOpen}
					onclick={() => configSearch.toggleReplace()}
				>Replace</button>
				<button type="button" class="button is-small" title="Close (Esc)" aria-label="Close find in config" onclick={close}>
					✕
				</button>
			</div>
		</div>

		{#if configSearch.replaceOpen}
			<div class="find-row">
				<input
					class="input is-small find-text"
					type="text"
					placeholder="Replace with"
					aria-label="Replacement text"
					autocomplete="off"
					spellcheck="false"
					value={configSearch.replacement}
					oninput={handleReplacementInput}
					onkeydown={handleReplacementKeydown}
				/>
				<div class="buttons has-addons mb-0">
					<button
						type="button"
						class="button is-small"
						title="Replace the current match (Enter in the replacement field)"
						disabled={configSearch.total === 0 || configSearch.activeMatch === null}
						onclick={replaceActive}
					>Replace one</button>
					<button
						type="button"
						class="button is-small is-warning is-light"
						title="Replace every match in the config"
						disabled={configSearch.total === 0}
						onclick={replaceAll}
					>Replace all</button>
				</div>
			</div>
		{/if}

		<div class="find-row find-options">
			<label class="checkbox is-size-7" for="config-find-case">
				<input
					id="config-find-case"
					type="checkbox"
					class="mr-1"
					checked={configSearch.matchCase}
					onchange={(event) => {
						configSearch.setMatchCase(event.currentTarget.checked);
						revealActive();
					}}
				/>
				Match case
			</label>
			<label class="checkbox is-size-7" for="config-find-word">
				<input
					id="config-find-word"
					type="checkbox"
					class="mr-1"
					checked={configSearch.wholeWord}
					onchange={(event) => {
						configSearch.setWholeWord(event.currentTarget.checked);
						revealActive();
					}}
				/>
				Whole word
			</label>
			<span class="is-size-7 has-text-success" role="status">{configSearch.status}</span>
		</div>
	</div>
{/if}

<style>
	.config-find {
		position: sticky;
		top: 0;
		z-index: 20;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.5rem 0.75rem;
		margin-bottom: 0.75rem;
		background: var(--bulma-scheme-main);
		border: 1px solid var(--bulma-border-weak);
		box-shadow: var(--bulma-shadow);
	}

	.find-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.find-text {
		flex: 1 1 12rem;
		min-width: 8rem;
	}

	.find-count {
		min-width: 4.5rem;
		text-align: right;
		white-space: nowrap;
	}

	.find-options {
		gap: 1rem;
	}

	:global(.config-search-hit) {
		outline: 2px solid var(--bulma-link);
		outline-offset: 2px;
		border-radius: var(--bulma-radius);
	}
</style>
