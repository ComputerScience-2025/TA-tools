import adapter from '@sveltejs/adapter-auto';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	// Consult https://svelte.dev/docs/kit/integrations
	// for more information about preprocessors
	preprocess: vitePreprocess(),
	kit: {
		// adapter-auto resolves the pre-installed `@sveltejs/adapter-vercel` (`@5` line for
		// SvelteKit 2, in devDependencies) on Vercel instead of `bun add`-installing it
		// unpinned at build time, and the `@vercel/nft` override in package.json pins the
		// fixed 1.x tracer it depends on. Do not remove either — see AGENTS.md
		// (Build & deployment).
		adapter: adapter(),
		alias: {
			// EPF core + its browser platform live in the sibling package. The core is
			// platform-agnostic by construction, so it bundles for the browser as-is.
			$epf: '../even-playingfield/src'
		}
	}
};

export default config;
