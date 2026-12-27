import { describe, expect, it } from "vitest";
import { GET } from "../src/routes/api/health/+server";

describe("GET /api/health", () => {
	it("returns 200 with ok status", async () => {
		const response = GET();
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ status: "ok" });
	});
});
