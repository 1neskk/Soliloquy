/**
 * The address for a link to another site. Firefox contacts the host of a link under the pointer, and
 * a model can put text of the chat into that name. So the link leads to `/out`, which leads on.
 */
export function outHref(url: string): string {
	return `/out?to=${encodeURIComponent(url)}`;
}
