import { z } from "zod";
import type { ToolRequest, ToolResult } from "../../domain/types";
import type { ToolDefinition } from "../providers/types";

export interface Tool extends ToolDefinition {
	/** Takes the arguments as the model wrote them. Bad ones give a result that says what is wrong. */
	run(args: string): Promise<ToolResult>;
}

export function defineTool<Schema extends z.ZodType>(spec: {
	name: string;
	description: string;
	schema: Schema;
	run(input: z.output<Schema>): ToolResult | Promise<ToolResult>;
}): Tool {
	const inputSchema: Record<string, unknown> = z.toJSONSchema(spec.schema, { io: "input" });
	// Some providers refuse a schema that names its dialect.
	delete inputSchema.$schema;
	return {
		name: spec.name,
		description: spec.description,
		inputSchema,
		async run(args) {
			let input: unknown;
			try {
				input = JSON.parse(args || "{}");
			} catch {
				return { ok: false, text: "The arguments are not valid JSON." };
			}
			const parsed = spec.schema.safeParse(input);
			if (!parsed.success) {
				return { ok: false, text: `Invalid arguments.\n${z.prettifyError(parsed.error)}` };
			}
			return spec.run(parsed.data);
		}
	};
}

/** Never rejects. The model gets every failure as a result and can react to it. */
export async function runTool(tools: Tool[], request: ToolRequest): Promise<ToolResult> {
	const tool = tools.find((entry) => entry.name === request.name);
	if (!tool) return { ok: false, text: `There is no tool with the name "${request.name}".` };
	try {
		return await tool.run(request.arguments);
	} catch (error) {
		const reason = error instanceof Error ? error.message : "unknown error";
		return { ok: false, text: `The tool failed: ${reason}` };
	}
}
