import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { parseSeedConfig } from "../../src/lib/server/providers/seed-config";

const examplePath = new URL("../../config/providers.example.json", import.meta.url);
const savedEnv: Record<string, string | undefined> = {};

function setEnv(name: string, value: string | undefined) {
	if (!(name in savedEnv)) {
		savedEnv[name] = process.env[name];
	}
	if (value === undefined) {
		delete process.env[name];
	} else {
		process.env[name] = value;
	}
}

afterEach(() => {
	for (const [name, value] of Object.entries(savedEnv)) {
		if (value === undefined) {
			delete process.env[name];
		} else {
			process.env[name] = value;
		}
	}
	for (const name of Object.keys(savedEnv)) {
		delete savedEnv[name];
	}
});

describe("config/providers.example.json", () => {
	it("resolves all entries with dummy keys", () => {
		setEnv("OPENAI_API_KEY", "dummy-openai-key");
		setEnv("ANTHROPIC_API_KEY", "dummy-anthropic-key");

		const entries = parseSeedConfig(readFileSync(examplePath, "utf8"));

		expect(entries).toEqual([
			{
				name: "Local OpenAI-compatible",
				kind: "openai-compatible",
				baseUrl: "http://host.docker.internal:1234/v1",
				enabled: true,
				apiKey: null
			},
			{
				name: "OpenAI",
				kind: "openai-compatible",
				baseUrl: "https://api.openai.com/v1",
				enabled: true,
				apiKey: "dummy-openai-key"
			},
			{
				name: "Anthropic",
				kind: "anthropic-compatible",
				baseUrl: "https://api.anthropic.com",
				enabled: true,
				apiKey: "dummy-anthropic-key"
			}
		]);
	});

	it("throws naming the missing environment variable", () => {
		setEnv("OPENAI_API_KEY", "dummy-openai-key");
		setEnv("ANTHROPIC_API_KEY", undefined);

		expect(() => parseSeedConfig(readFileSync(examplePath, "utf8"))).toThrow(
			/ANTHROPIC_API_KEY/
		);
	});
});
