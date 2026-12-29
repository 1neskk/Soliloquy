import { error } from "@sveltejs/kit";
import { escapeHtml } from "$lib/chat/escape";
import type { RequestHandler } from "./$types";

/** Leads to another site. See `outHref`. */
export const GET: RequestHandler = ({ url }) => {
	const target = URL.parse(url.searchParams.get("to") ?? "");
	if (!target || !/^https?:$/.test(target.protocol)) error(400, "This is not a web address.");
	const address = escapeHtml(target.href);
	// A page and not a redirect, because an image in a reply would follow a redirect without a click.
	return new Response(
		`<!doctype html><meta charset="utf-8"><title>${address}</title><meta http-equiv="refresh" content="0;url=${address}"><a href="${address}">${address}</a>`,
		{
			headers: {
				"Content-Type": "text/html; charset=utf-8",
				"Content-Security-Policy": "default-src 'none'",
				"Referrer-Policy": "no-referrer"
			}
		}
	);
};
