import { SvelteMap } from "svelte/reactivity";
import {
	asMessageId,
	type Conversation,
	type ConversationId,
	type Message,
	type ModelRef
} from "../domain/types";
import { readStreamEvents } from "./stream";

type ChatPhase =
	| { phase: "idle" }
	| { phase: "streaming"; abort: AbortController }
	| { phase: "error"; message: string };

interface SendInput {
	content: string;
	model: ModelRef;
	/** False on a retry, when the user message is already in the list. */
	appendUser: boolean;
	onCreated: (conversation: Conversation) => void;
}

/**
 * Sessions with a reply in progress, on screen or not. This is module state so
 * that a reply also survives a visit to the settings page. A session leaves when
 * its reply ends, because the server has stored the final messages by then.
 */
export const running = new SvelteMap<ConversationId, ChatSession>();

/** One chat and its own stream. Showing another chat does not touch it. */
export class ChatSession {
	conversationId: ConversationId | null = $state(null);
	messages: Message[] = $state([]);
	phase: ChatPhase = $state({ phase: "idle" });
	/** Whether the next message lets the model search the web. */
	web: boolean = $state(false);

	constructor(conversationId: ConversationId | null = null, messages: Message[] = []) {
		this.conversationId = conversationId;
		this.messages = messages;
	}

	get streaming(): boolean {
		return this.phase.phase === "streaming";
	}

	stop() {
		if (this.phase.phase === "streaming") this.phase.abort.abort();
	}

	/** Resolves when the reply ends, for any reason. */
	async send({ content, model, appendUser, onCreated }: SendInput): Promise<void> {
		if (this.streaming) return;
		const { web } = this;
		const abort = new AbortController();
		this.phase = { phase: "streaming", abort };

		let conversationId = this.conversationId;
		if (!conversationId) {
			try {
				const res = await fetch("/api/conversations", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ model, title: content.slice(0, 40) })
				});
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const created = (await res.json()) as Conversation;
				conversationId = created.id;
				this.conversationId = conversationId;
				onCreated(created);
			} catch (error) {
				this.phase = {
					phase: "error",
					message: error instanceof Error ? error.message : "Failed to create conversation"
				};
				return;
			}
		}
		running.set(conversationId, this);

		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- formatted once, never mutated
		const now = new Date().toISOString();
		if (appendUser) {
			this.messages.push({
				id: asMessageId(crypto.randomUUID()),
				conversationId,
				role: "user",
				content,
				model,
				status: "complete",
				createdAt: now,
				stats: null,
				toolCalls: []
			});
		}
		this.messages.push({
			id: asMessageId(crypto.randomUUID()),
			conversationId,
			role: "assistant",
			content: "",
			model,
			status: "streaming",
			createdAt: now,
			stats: null,
			toolCalls: []
		});
		// Access through the $state proxy so mutations stay reactive.
		const placeholder = this.messages[this.messages.length - 1];

		// Render at most once per frame. Tokens can arrive faster than a long message renders.
		let pending = "";
		let frame = 0;
		const flush = () => {
			cancelAnimationFrame(frame);
			frame = 0;
			placeholder.content += pending;
			pending = "";
		};

		let finished = false;
		try {
			const res = await fetch(`/api/conversations/${conversationId}/messages`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ content, model, web }),
				signal: abort.signal
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			for await (const event of readStreamEvents(res, abort.signal)) {
				if (event.type === "token") {
					pending += event.text;
					frame ||= requestAnimationFrame(flush);
				} else if (event.type === "tool_call") {
					// The place of the call counts all the text before it.
					flush();
					placeholder.toolCalls.push(event.call);
				} else if (event.type === "tool_result") {
					const call = placeholder.toolCalls.find((entry) => entry.id === event.id && !entry.result);
					if (call) call.result = event.result;
				} else if (event.type === "done") {
					finished = true;
					placeholder.status = "complete";
					placeholder.stats = event.stats;
				} else if (event.type === "error") {
					finished = true;
					placeholder.status = "error";
					this.phase = { phase: "error", message: event.message };
				}
			}
			if (!finished) placeholder.status = abort.signal.aborted ? "aborted" : "complete";
		} catch (error) {
			if (abort.signal.aborted) {
				placeholder.status = "aborted";
			} else {
				placeholder.status = "error";
				this.phase = {
					phase: "error",
					message: error instanceof Error ? error.message : "Stream failed"
				};
			}
		}

		flush();
		if (this.streaming) this.phase = { phase: "idle" };
		running.delete(conversationId);
	}
}
