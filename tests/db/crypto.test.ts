import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptKey, encryptKey, getEncryptionKey } from "../../src/lib/server/crypto";

const validSecret = () => Buffer.from(randomBytes(32)).toString("base64");
let savedSecret: string | undefined;

beforeEach(() => {
	savedSecret = process.env.PROVIDER_KEY_SECRET;
	process.env.PROVIDER_KEY_SECRET = validSecret();
});

afterEach(() => {
	if (savedSecret === undefined) {
		delete process.env.PROVIDER_KEY_SECRET;
	} else {
		process.env.PROVIDER_KEY_SECRET = savedSecret;
	}
});

describe("crypto", () => {
	it("round trips a key through encrypt and decrypt", () => {
		const encrypted = encryptKey("sk-test-secret");
		expect(encrypted.ciphertext).not.toBe("sk-test-secret");
		expect(encrypted.ciphertext).not.toContain("sk-test-secret");
		expect(decryptKey(encrypted)).toBe("sk-test-secret");
	});

	it("uses a fresh IV for each encryption", () => {
		const first = encryptKey("same-value");
		const second = encryptKey("same-value");
		expect(first.iv).not.toBe(second.iv);
		expect(first.ciphertext).not.toBe(second.ciphertext);
	});

	it("rejects a missing secret", () => {
		delete process.env.PROVIDER_KEY_SECRET;
		expect(() => getEncryptionKey()).toThrow(/PROVIDER_KEY_SECRET is not set/);
	});

	it("rejects a secret that is not valid base64", () => {
		process.env.PROVIDER_KEY_SECRET = "not base64!!";
		expect(() => getEncryptionKey()).toThrow(/not valid base64/);
	});

	it("rejects a secret that does not decode to 32 bytes", () => {
		process.env.PROVIDER_KEY_SECRET = Buffer.from(randomBytes(16)).toString("base64");
		expect(() => getEncryptionKey()).toThrow(/exactly 32 bytes/);
	});

	it("fails to decrypt tampered ciphertext", () => {
		const encrypted = encryptKey("secret");
		const tampered = Buffer.from(encrypted.ciphertext, "base64");
		tampered[0] ^= 1;
		expect(() =>
			decryptKey({ ciphertext: tampered.toString("base64"), iv: encrypted.iv })
		).toThrow();
	});
});
