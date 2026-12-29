import { segments } from "../../chat/segments";
import type { Message, ToolCall } from "../../domain/types";
import type { AnsweredCall, ChatMessage, ToolDefinition } from "../providers/types";

const UNFINISHED = { ok: false, text: "Stopped before it finished." };

/**
 * Turns stored messages into what a provider gets. Calls of tools that are not in `tools` are left
 * out, so the results of a tool reach a model only while it may call that tool.
 */
export function toChatMessages(messages: Message[], tools: ToolDefinition[]): ChatMessage[] {
	const names = new Set(tools.map((tool) => tool.name));
	let count = 0;
	// Each server has its own rules for ids, and a chat can move between servers. Nine letters and
	// digits, unique in the chat, pass all of them.
	const answer = (call: ToolCall): AnsweredCall => ({
		id: `past${String(++count).padStart(5, "0")}`,
		name: call.name,
		arguments: call.arguments,
		result: call.result ?? UNFINISHED
	});

	return messages.flatMap((message): ChatMessage[] => {
		if (message.role === "system") return [];
		if (message.role === "user") return [{ role: "user", content: message.content }];
		const toolCalls = message.toolCalls.filter((call) => names.has(call.name));
		const turns: ChatMessage[] = [];
		let text = "";
		for (const segment of segments({ content: message.content, toolCalls })) {
			if (segment.type === "text") {
				text = segment.text;
			} else {
				turns.push({ role: "assistant", content: text, calls: segment.calls.map(answer) });
				text = "";
			}
		}
		if (text) turns.push({ role: "assistant", content: text });
		return turns;
	});
}
