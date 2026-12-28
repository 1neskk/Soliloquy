import { describe, expect, it } from "vitest";
import { contextLengthOf } from "../../src/lib/chat/models";
import type { ModelGroup } from "../../src/lib/chat/types";
import { asProviderId } from "../../src/lib/domain/types";

const groups: ModelGroup[] = [
	{
		providerId: asProviderId("a"),
		name: "OpenAI",
		models: [
			{ id: "gpt-4o", contextLength: 128_000 },
			{ id: "gpt-4o-mini", contextLength: null },
			{ id: "o3-mini", contextLength: null }
		]
	},
	{
		providerId: asProviderId("b"),
		name: "OpenRouter",
		models: [
			{ id: "openai/gpt-4o", contextLength: null },
			{ id: "qwen/Qwen3-30B", contextLength: null },
			{ id: "gpt-4o", contextLength: 64_000 }
		]
	},
	{ providerId: asProviderId("c"), name: "Empty", models: [] }
];

describe("contextLengthOf", () => {
	const lengthOf = (provider: string, modelId: string) =>
		contextLengthOf(groups, { providerId: asProviderId(provider), modelId });

	it("finds the model under its own provider", () => {
		expect(lengthOf("a", "gpt-4o")).toBe(128_000);
		expect(lengthOf("b", "gpt-4o")).toBe(64_000);
	});

	it("is null for an unreported length, a model that is gone, and no model", () => {
		expect(lengthOf("a", "o3-mini")).toBeNull();
		expect(lengthOf("a", "gone")).toBeNull();
		expect(lengthOf("gone", "gpt-4o")).toBeNull();
		expect(contextLengthOf(groups, null)).toBeNull();
	});
});
