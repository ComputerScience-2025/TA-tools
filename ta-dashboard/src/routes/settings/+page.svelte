<svelte:head>
    <title>Settings</title>
</svelte:head>

<script lang="ts">
    import {GitHubWrapper} from "$lib/github";
    import type {GitHubTokenLiveness} from "$lib/github";
    import {darkMode, GITHUB_PAT} from "$lib/stores";

    const CLASSIC_TOKEN_CREATION_URL = "https://github.com/settings/tokens/new?description=TA%20Dashboard&scopes=repo";

    let checkingToken = $state(false);
    let tokenLiveness: GitHubTokenLiveness | null = $state(null);
    let checkedToken = $state("");

    // A verdict only describes the token it was run against, so hide it once the field changes.
    let tokenLivenessStale: boolean = $derived(tokenLiveness !== null && checkedToken !== $GITHUB_PAT.trim());

    async function checkTokenButton() {
        let token = $GITHUB_PAT.trim();
        if (token.length === 0) {
            return;
        }

        checkingToken = true;
        try {
            tokenLiveness = await GitHubWrapper.checkTokenLiveness(token);
            checkedToken = token;
        } catch (e) {
            tokenLiveness = {state: "unknown", message: e instanceof Error ? e.message : String(e)};
            checkedToken = token;
        } finally {
            checkingToken = false;
        }
    }
</script>

<h1 class="title is-1">Settings</h1>
<p>All changes are saved automatically, instead please refresh the page to make sure the singletons are initialized with the latest parameters</p>

<hr>

<section>
    <h2 class="title is-2">Appearance</h2>

    <label class="checkbox" for="dark-mode-toggle">
        <input
            type="checkbox"
            id="dark-mode-toggle"
            bind:checked={$darkMode}
            class="mr-2"
        />
        Dark mode
    </label>

    <p class="is-size-7 has-text-grey mt-2">
        Applies to every page in the dashboard.
    </p>
</section>

<hr>

<section>
    <h2 class="title is-2">GitHub</h2>

    <label for="GITHUB_PAT">GitHub Personal Access Token (Classic):</label>
    <div class="field has-addons">
        <div class="control is-expanded">
            <input class="input" type="text" bind:value={$GITHUB_PAT} id="GITHUB_PAT" placeholder="ghp_…" />
        </div>
        <div class="control">
            <button
                class="button is-link"
                onclick={checkTokenButton}
                disabled={checkingToken || $GITHUB_PAT.trim().length === 0}
            >
                {checkingToken ? "Checking…" : "Check token"}
            </button>
        </div>
    </div>

    <p class="is-size-7 has-text-grey mt-2">
        The check asks <code>api.github.com/user</code> with the token currently in the field, so it does not need a
        page reload. GitHub does not expose token expiry dates to browsers, so this only tells you whether the token is
        still accepted; a token that expires tomorrow will still show as valid.
    </p>

    {#if tokenLiveness !== null && !tokenLivenessStale}
        {#if tokenLiveness.state === "alive"}
            <article class="message is-success mt-3">
                <div class="message-body">
                    <p>Token is valid: GitHub accepted it, so it is not expired or revoked.</p>
                    {#if tokenLiveness.scopes.length > 0}
                        <p class="is-size-7 mt-2">
                            Scopes: <code>{tokenLiveness.scopes.join(", ")}</code>
                        </p>
                    {:else}
                        <p class="is-size-7 mt-2">
                            GitHub reported no classic scopes; this may be a fine-grained token.
                        </p>
                    {/if}
                </div>
            </article>
        {:else if tokenLiveness.state === "rejected"}
            <article class="message is-danger mt-3">
                <div class="message-body">
                    <p>
                        GitHub rejected this token (HTTP {tokenLiveness.status}). It has probably expired or been
                        revoked; create a new one below.
                    </p>
                    <p class="is-size-7 mt-2"><code>{tokenLiveness.message}</code></p>
                </div>
            </article>
        {:else}
            <article class="message is-warning mt-3">
                <div class="message-body">
                    <p>Could not verify the token. {tokenLiveness.message}</p>
                </div>
            </article>
        {/if}
    {:else if tokenLivenessStale}
        <p class="is-size-7 has-text-grey mt-2">The token changed since the last check; run the check again.</p>
    {/if}

    <article class="message is-info mt-5">
        <div class="message-header">
            <p>Need a new token?</p>
        </div>
        <div class="message-body">
            <p class="mb-3">
                Create a classic token with the <code>repo</code> scope (full control of repositories).
            </p>
            <a class="button is-link" href={CLASSIC_TOKEN_CREATION_URL} target="_blank" rel="noopener">
                Create GitHub Token
            </a>
            <p class="is-size-7 mt-3">
                GitHub opens the token form with the description filled in and the <code>repo</code> checkbox checked.
                Paste the generated token into the field above.
            </p>
        </div>
    </article>
</section>

<hr>
