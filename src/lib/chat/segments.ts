import type { ToolCall } from "../domain/types";

export type Segment = { type: "text"; text: string } | { type: "calls"; calls: ToolCall[] };

/** Splits a reply where its tool calls happened. Text without visible characters is left out. */
export function segments(message: { content: string; toolCalls: ToolCall[] }): Segment[] {
	const result: Segment[] = [];
	let position = 0;
	const addText = (end: number) => {
		const text = message.content.slice(position, end);
		if (text.trim()) result.push({ type: "text", text });
		position = end;
	};
	for (const call of message.toolCalls) {
		addText(call.at);
		const last = result.at(-1);
		if (last?.type === "calls") last.calls.push(call);
		else result.push({ type: "calls", calls: [call] });
	}
	addText(message.content.length);
	return result;
}
