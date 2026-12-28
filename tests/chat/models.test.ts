import { describe, expect, it } from "vitest";
import { contextLengthOf, filterModels } from "../../src/lib/chat/models";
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

function found(query: string): Record<string, string[]> {
	return Object.fromEntries(
		filterModels(groups, query).map((group) => [group.name, group.models.map((model) => model.id)])
	);
}

describe("filterModels", () => {
	it("keeps every model for a blank query and drops providers without models", () => {
		const all = {
			OpenAI: ["gpt-4o", "gpt-4o-mini", "o3-mini"],
			OpenRouter: ["openai/gpt-4o", "qwen/Qwen3-30B", "gpt-4o"]
		};
		expect(found("")).toEqual(all);
		expect(found("  ")).toEqual(all);
	});

	it("ignores case and drops providers without a match", () => {
		expect(found("qWEN")).toEqual({ OpenRouter: ["qwen/Qwen3-30B"] });
	});

	it("needs every word, in any order", () => {
		expect(found("mini gpt")).toEqual({ OpenAI: ["gpt-4o-mini"] });
	});

	it("matches the provider name together with the model", () => {
		expect(found("openrouter 4o")).toEqual({ OpenRouter: ["openai/gpt-4o", "gpt-4o"] });
	});

	it("returns nothing when no model matches", () => {
		expect(filterModels(groups, "llama")).toEqual([]);
	});

	it("does not change its input", () => {
		filterModels(groups, "mini");
		expect(groups[0].models).toHaveLength(3);
	});
});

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
