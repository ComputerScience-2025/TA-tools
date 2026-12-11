/**
 * Download a text payload as a file.
 *
 * Shared by the file browser (outputs, results viewer) and the EPF config
 * editor/library, which previously each had to reach for a Blob themselves.
 * Inputs are decoded text (Markdown, TOML, …), so the saved file is the
 * text re-encoded as UTF-8.
 */

const MIME_BY_EXTENSION: Record<string, string> = {
	md: "text/markdown;charset=utf-8",
	markdown: "text/markdown;charset=utf-8",
	toml: "application/toml;charset=utf-8",
	json: "application/json;charset=utf-8",
	html: "text/html;charset=utf-8",
	txt: "text/plain;charset=utf-8"
};
const FALLBACK_MIME = "text/plain;charset=utf-8";
const FALLBACK_NAME = "download";

/** MIME type for a download, chosen from the filename's extension. */
export function mimeTypeForFileName(filename: string): string {
	const name = downloadFileName(filename).toLowerCase();
	const dot = name.lastIndexOf(".");
	if (dot < 0 || dot === name.length - 1) {
		return FALLBACK_MIME;
	}
	return MIME_BY_EXTENSION[name.slice(dot + 1)] ?? FALLBACK_MIME;
}

/**
 * The file name to save as: the last non-empty path segment of
 * `pathOrName`, or a fallback when there is none.
 */
export function downloadFileName(pathOrName: string): string {
	const segments = pathOrName.split(/[\\/]+/).filter((segment) => segment.length > 0);
	return segments[segments.length - 1] ?? FALLBACK_NAME;
}

/** Save `text` as a downloaded file named after `filename`'s last segment. */
export function downloadFile(filename: string, text: string): void {
	const blob = new Blob([text], { type: mimeTypeForFileName(filename) });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = downloadFileName(filename);
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), 0);
}
