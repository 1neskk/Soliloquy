import type { DocumentInfo } from "./domain/types";

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
export const TOO_LARGE = "This file is larger than 20 MB.";

/** One line under the name of a document. */
export function describeDocument({ size, parts, createdAt }: DocumentInfo): string {
	const kilobytes = Math.ceil(size / 1024);
	return [
		kilobytes < 1000 ? `${kilobytes} KB` : `${(size / 1024 ** 2).toFixed(1)} MB`,
		parts === 1 ? "1 part" : `${parts.toLocaleString("en-US")} parts`,
		new Date(createdAt).toLocaleDateString("en-US", {
			month: "short",
			day: "numeric",
			year: "numeric"
		})
	].join(" · ");
}

/** Stores a file. Rejects with a sentence for the user. `onProgress` gets the share that was sent. */
export function uploadDocument(
	file: File,
	onProgress: (share: number) => void
): Promise<DocumentInfo> {
	return new Promise((resolve, reject) => {
		if (file.size > MAX_DOCUMENT_BYTES) {
			reject(new Error(TOO_LARGE));
			return;
		}
		// fetch does not report how much of a body it has sent.
		const request = new XMLHttpRequest();
		request.open("PUT", `/api/documents/${encodeURIComponent(file.name)}`);
		request.setRequestHeader("Content-Type", "application/octet-stream");
		request.responseType = "json";
		request.upload.onprogress = (event) => onProgress(event.loaded / event.total);
		request.onload = () => {
			const body = request.response as (DocumentInfo & { error?: string }) | null;
			if (request.status === 200 && body) resolve(body);
			else reject(new Error(body?.error ?? `The server answered with HTTP ${request.status}.`));
		};
		request.onerror = () => {
			reject(new Error("The upload failed. A folder can't be added, only the files in it."));
		};
		request.send(file);
	});
}
