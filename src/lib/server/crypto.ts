import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function getEncryptionKey(): Buffer {
	const raw = process.env.PROVIDER_KEY_SECRET;
	if (raw === undefined || raw === "") {
		throw new Error(
			"PROVIDER_KEY_SECRET is not set. Set it to a base64-encoded 32-byte value."
		);
	}
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 !== 0) {
		throw new Error(
			"PROVIDER_KEY_SECRET is not valid base64. Set it to a base64-encoded 32-byte value."
		);
	}
	const decoded = Buffer.from(raw, "base64");
	if (decoded.length !== 32 || decoded.toString("base64") !== raw) {
		throw new Error(
			"PROVIDER_KEY_SECRET must decode to exactly 32 bytes. Set it to a base64-encoded 32-byte value."
		);
	}
	return decoded;
}

export function encryptKey(plaintext: string): { ciphertext: string; iv: string } {
	const key = getEncryptionKey();
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
	const withTag = Buffer.concat([encrypted, cipher.getAuthTag()]);
	return {
		ciphertext: withTag.toString("base64"),
		iv: iv.toString("base64")
	};
}

export function decryptKey(encrypted: { ciphertext: string; iv: string }): string {
	const key = getEncryptionKey();
	const data = Buffer.from(encrypted.ciphertext, "base64");
	const tag = data.subarray(data.length - 16);
	const body = data.subarray(0, data.length - 16);
	const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(encrypted.iv, "base64"));
	decipher.setAuthTag(tag);
	return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}
