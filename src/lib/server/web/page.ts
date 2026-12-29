import type { LookupAddress } from "node:dns";
import { Resolver } from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { BlockList, isIP, isIPv4 } from "node:net";
import os from "node:os";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip } from "node:zlib";
import { withTimeout } from "../abort";
import { toText } from "./text";

const TIME_LIMIT_SECONDS = 10;
const MAX_REDIRECTS = 5;
/** Of the decoded page. A small gzip file can hold gigabytes. */
const MAX_BYTES = 2 * 1024 * 1024;

const READABLE_TYPE = /^(text\/.+|application\/(xhtml\+xml|json))$/;
const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)$/;

function blockList(subnets: string[]): BlockList {
	const list = new BlockList();
	for (const subnet of subnets) {
		const [address, prefix] = subnet.split("/");
		list.addSubnet(address, Number(prefix), isIPv4(address) ? "ipv4" : "ipv6");
	}
	return list;
}

/** Private, local, and reserved ranges. 100.64.0.0/10 is also the tailnet. */
const RESERVED = blockList([
	"0.0.0.0/8",
	"10.0.0.0/8",
	"100.64.0.0/10",
	"127.0.0.0/8",
	"169.254.0.0/16",
	"172.16.0.0/12",
	"192.0.0.0/24",
	"192.0.2.0/24",
	"192.88.99.0/24",
	"192.168.0.0/16",
	"198.18.0.0/15",
	"198.51.100.0/24",
	"203.0.113.0/24",
	"224.0.0.0/4",
	"240.0.0.0/4",
	"2001::/23",
	"2001:db8::/32",
	"2002::/16",
	"3fff::/20"
]);
/** The only IPv6 range in public use. Everything outside it is local, mapped, or not assigned. */
const PUBLIC_IPV6 = blockList(["2000::/3"]);

/**
 * The networks this machine is in. At home, their IPv6 addresses are public ones. A provider gives a
 * home up to a /56, and the address of an interface can name less of it, down to itself alone.
 */
function ownNetworks(): BlockList {
	const interfaces = Object.values(os.networkInterfaces()).flatMap((entries) => entries ?? []);
	return blockList(
		interfaces.flatMap(({ address, cidr, family }) => {
			if (!cidr) return [];
			if (family === "IPv4") return cidr;
			// The others are refused anyway. A wide range around ::1 would contain all of IPv4.
			if (!PUBLIC_IPV6.check(address, "ipv6")) return [];
			return `${address}/${Math.min(56, Number(cidr.split("/")[1]))}`;
		})
	);
}

function isPublic(address: string): boolean {
	const family = isIPv4(address) ? "ipv4" : "ipv6";
	return (
		(family === "ipv4" || PUBLIC_IPV6.check(address, family)) &&
		!RESERVED.check(address, family) &&
		!ownNetworks().check(address, family)
	);
}

/**
 * Asks the name servers directly. The lookup of the system has two slots for the whole process, and
 * names that never answer would keep the providers and the search server waiting.
 */
async function resolve(name: string): Promise<LookupAddress[]> {
	const literal = isIP(name);
	if (literal) return [{ address: name, family: literal }];
	const resolver = new Resolver({ timeout: 2000, tries: 2 });
	const [four, six] = await Promise.allSettled([resolver.resolve4(name), resolver.resolve6(name)]);
	if (four.status === "rejected" && six.status === "rejected") throw four.reason;
	return [
		...(four.status === "fulfilled" ? four.value : []).map((address) => ({ address, family: 4 })),
		...(six.status === "fulfilled" ? six.value : []).map((address) => ({ address, family: 6 }))
	];
}

/**
 * Decides whether a page may be opened. Returns the address to connect to, or throws. The caller has
 * to connect to exactly this address, because the name can lead somewhere else a moment later.
 */
export async function admit(
	url: URL,
	lookup: (name: string) => Promise<LookupAddress[]> = resolve
): Promise<LookupAddress> {
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error("Only http and https addresses can be opened.");
	}
	if (url.port) throw new Error("Only addresses with the default port can be opened.");
	if (url.username || url.password) {
		throw new Error("An address with a user name or a password cannot be opened.");
	}
	const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ""));
	if (addresses.length === 0 || !addresses.every(({ address }) => isPublic(address))) {
		throw new Error(`${url.hostname} is not on the public internet.`);
	}
	return addresses[0];
}

/** Sends one request to the given address. TLS still checks the certificate against the name. */
function get(url: URL, { address, family }: LookupAddress, signal: AbortSignal) {
	return new Promise<IncomingMessage>((resolve, reject) => {
		(url.protocol === "https:" ? https : http)
			.get(
				url,
				{
					agent: false,
					headers: {
						Accept: "text/html, application/xhtml+xml, text/*;q=0.9, application/json;q=0.8",
						"Accept-Encoding": "gzip, br",
						"User-Agent": "Mozilla/5.0 (compatible; page reader)"
					},
					lookup: (_name, options, done) =>
						options.all ? done(null, [{ address, family }]) : done(null, address, family),
					signal
				},
				resolve
			)
			.on("error", reject);
	});
}

function decoded(response: IncomingMessage): Readable {
	const encoding = response.headers["content-encoding"]?.trim().toLowerCase() || "identity";
	if (encoding === "identity") return response;
	// The loop that reads the last stream sees every error, so the callback has nothing to do.
	if (encoding === "gzip") return pipeline(response, createGunzip(), () => {});
	if (encoding === "br") return pipeline(response, createBrotliDecompress(), () => {});
	throw new Error(`The page has the unknown encoding ${encoding}.`);
}

async function readBody(response: IncomingMessage): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of decoded(response)) {
		chunks.push(chunk as Buffer);
		size += (chunk as Buffer).length;
		if (size >= MAX_BYTES) break;
	}
	return Buffer.concat(chunks).subarray(0, MAX_BYTES);
}

function decodeText(body: Buffer, contentType: string): string {
	const charset =
		/charset\s*=\s*["']?([^\s"';]+)/i.exec(contentType) ??
		/<meta[^>]+charset\s*=\s*["']?([^\s"'/>;]+)/i.exec(body.toString("latin1", 0, 1024));
	try {
		return new TextDecoder(charset?.[1]).decode(body);
	} catch {
		return new TextDecoder().decode(body);
	}
}

export interface Page {
	/** Where the redirects ended, without a fragment. */
	url: string;
	/** Empty for a page without one. */
	title: string;
	text: string;
}

async function toPage(url: URL, response: IncomingMessage): Promise<Page> {
	const status = response.statusCode ?? 0;
	if (status < 200 || status > 299) throw new Error(`The server answered with status ${status}.`);
	const contentType = response.headers["content-type"] ?? "";
	const type = contentType.split(";")[0].trim().toLowerCase();
	if (!READABLE_TYPE.test(type)) {
		throw new Error(`The address leads to ${type || "a file of unknown type"}, which is not text.`);
	}
	const text = decodeText(await readBody(response), contentType);
	url.hash = "";
	return { url: url.href, ...(HTML_TYPE.test(type) ? toText(text) : { title: "", text: text.trim() }) };
}

/**
 * Opens a page and returns its text. Every address on the way there, redirects included, goes
 * through the gate first. fetch cannot connect to a chosen address, so this uses node:http.
 */
export function readPage(
	address: string | URL,
	signal: AbortSignal,
	gate: (url: URL) => Promise<LookupAddress> = admit
): Promise<Page> {
	return withTimeout(signal, TIME_LIMIT_SECONDS, async (signal) => {
		let url = new URL(address);
		for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
			const response = await get(url, await gate(url), signal);
			const { location } = response.headers;
			const redirected = [301, 302, 303, 307, 308].includes(response.statusCode ?? 0);
			if (!redirected || !location) return toPage(url, response);
			url = new URL(location, url);
		}
		throw new Error(`The page redirects more than ${MAX_REDIRECTS} times.`);
	});
}
