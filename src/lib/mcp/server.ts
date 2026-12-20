import "server-only";
import { z } from "zod";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { clientForToken } from "./auth";
import { addEntry, getSummary, listCategories, listRecent, ToolError } from "./tools";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const addInput = z.object({
  amount: z.number().positive().max(5000).describe("Amount in the user's base currency, at most 5000"),
  category_id: z.string().uuid().describe("Category id from list_categories"),
  note: z.string().trim().max(200).optional().describe("Short note, shown as the description"),
  date: isoDate.optional().describe("Defaults to today in the user's time zone; up to 31 days back"),
});

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> };
}

/** Runs a tool with the caller's token; tool errors come back as isError results the widget can show. */
async function run(ctx: ServerContext, fn: (sb: ReturnType<typeof clientForToken>) => Promise<unknown>) {
  const token = ctx.http?.authInfo?.token;
  if (!token) return { isError: true, content: [{ type: "text" as const, text: "Not signed in" }] };
  try {
    const data = await fn(clientForToken(token));
    return ok(Array.isArray(data) ? { items: data } : data);
  } catch (e) {
    const message = e instanceof ToolError ? e.message : "Something went wrong. Try again";
    if (!(e instanceof ToolError)) console.error("mcp tool crashed");
    return { isError: true, content: [{ type: "text" as const, text: message }] };
  }
}

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

export function registerTools(server: McpServer) {
  server.registerTool(
    "list_categories",
    {
      title: "List categories",
      description: "The user's active expense and income categories (id, name, kind). Use the ids for add_expense and add_income, and for widget presets.",
      inputSchema: z.object({ kind: z.enum(["expense", "income"]).optional() }),
      annotations: READ,
    },
    async ({ kind }, ctx) => run(ctx, (sb) => listCategories(sb, kind)),
  );

  server.registerTool(
    "get_summary",
    {
      title: "Month summary",
      description: "Spending for a month in the user's base currency: total spent, income, net, entry count, and the top 5 categories with their share. Defaults to the current month.",
      inputSchema: z.object({ month: month.optional().describe("YYYY-MM") }),
      annotations: READ,
    },
    async ({ month: m }, ctx) => run(ctx, (sb) => getSummary(sb, m)),
  );

  server.registerTool(
    "list_recent",
    {
      title: "Recent entries",
      description: "The most recently added transactions (newest first), to confirm what was just saved.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(10).optional() }),
      annotations: READ,
    },
    async ({ limit }, ctx) => run(ctx, (sb) => listRecent(sb, limit ?? 5)),
  );

  server.registerTool(
    "add_expense",
    {
      title: "Add expense",
      description: "Saves one expense for the user in an expense category. Limited to 20 adds a minute and 100 a day.",
      inputSchema: addInput,
      annotations: WRITE,
    },
    async (input, ctx) => run(ctx, (sb) => addEntry(sb, "expense", input)),
  );

  server.registerTool(
    "add_income",
    {
      title: "Add income",
      description: "Saves one income entry for the user in an income category. Limited to 20 adds a minute and 100 a day.",
      inputSchema: addInput,
      annotations: WRITE,
    },
    async (input, ctx) => run(ctx, (sb) => addEntry(sb, "income", input)),
  );
}
