import { webSearchUrl } from "$lib/server/web/search";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = () => ({ webSearch: webSearchUrl() !== null });
