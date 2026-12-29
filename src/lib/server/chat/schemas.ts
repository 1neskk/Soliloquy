import { z } from "zod";
import { asProviderId, type ModelRef } from "../../domain/types";
import type { ProviderRegistry } from "./run";

export const modelRefSchema = z.object({
	providerId: z.string().min(1),
	modelId: z.string().min(1)
});

export function toModelRef(value: z.infer<typeof modelRefSchema>): ModelRef {
	return { providerId: asProviderId(value.providerId), modelId: value.modelId };
}

/** Parse a JSON body at the boundary. Returns a 400 Response on bad input. */
export async function parseJsonBody<T>(
	request: Request,
	schema: z.ZodType<T>
): Promise<T | Response> {
	let raw: unknown;
	try {
		raw = await request.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		return Response.json(
			{ error: "Invalid request body", issues: parsed.error.issues },
			{ status: 400 }
		);
	}
	return parsed.data;
}

/** A model resolves when its provider is in the registry (enabled only). */
export function modelResolves(registry: ProviderRegistry, model: ModelRef): boolean {
	return registry.get(model.providerId) !== undefined;
}
