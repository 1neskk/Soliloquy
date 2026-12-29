import { z } from "zod";
import type { ProviderInput } from "../../domain/types";

export const providerInputSchema = z.object({
	name: z.string().trim().min(1),
	kind: z.enum(["openai-compatible", "anthropic-compatible"]),
	baseUrl: z.string().url(),
	enabled: z.boolean(),
	apiKey: z.string()
}) satisfies z.ZodType<ProviderInput>;
