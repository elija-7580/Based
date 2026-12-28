// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kleines MCP-Programm über stdin/stdout für own-services.test.ts.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const server = new McpServer({ name: "garden", version: "1" });
server.registerTool("garden", { annotations: { readOnlyHint: true } }, () => ({ content: [{ type: "text", text: process.env.GARDEN ?? "empty" }] }));
server.registerTool("pid", {}, () => ({ content: [{ type: "text", text: String(process.pid) }] }));
await server.connect(new StdioServerTransport());
