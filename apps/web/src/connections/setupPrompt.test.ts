// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { googleSetupPrompt } from "./setupPrompt.js";

describe("Einrichtungs-Prompt für Google", () => {
  const workspace = googleSetupPrompt({
    app: "Based Next", redirect: "http://127.0.0.1:47821/oauth/callback", agent: true,
    scopes: ["https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/drive.readonly", "https://www.googleapis.com/auth/drive.file"],
    mcpHosts: ["drivemcp.googleapis.com"], apis: ["Google Drive API"],
  });

  it("nennt die genauen Werte aus Based: Adresse, Rechte ohne Doppelte, Dienste, Haken für Agenten", () => {
    expect(workspace).toContain("Authorized redirect URIs: http://127.0.0.1:47821/oauth/callback");
    expect(workspace).toContain("drive.file, drive.readonly (each starts with https://www.googleapis.com/auth/)");
    expect(workspace).toContain("drivemcp.googleapis.com");
    expect(workspace).toContain("Use this client for an AI-powered agent");
    expect(workspace).toContain("Application type: Web application");
  });

  it("hält die drei Regeln fest: Mensch meldet an, Geheimnis nie in den Chat, nichts Bestehendes ändern", () => {
    expect(workspace).toContain("I sign in, answer two-factor prompts and accept terms myself");
    expect(workspace).toContain("Never read the client secret aloud, write it into this chat or store it anywhere");
    expect(workspace).toContain("change no existing project or client");
  });

  it("Gmail am Server: voller Scope bleibt ganz, kein Agenten-Haken, keine MCP-Dienste", () => {
    const mail = googleSetupPrompt({ app: "Based", redirect: "https://based.test/oauth/callback", scopes: ["https://mail.google.com/", "https://www.googleapis.com/auth/contacts"], apis: ["Gmail API", "People API"] });
    expect(mail).toContain("   https://mail.google.com/");
    expect(mail).toContain("contacts (each starts with");
    expect(mail).not.toContain("AI-powered agent");
    expect(mail).not.toContain("MCP services");
    expect(mail).toContain("https://based.test/oauth/callback");
  });

  it("ohne Adresse (lokaler Server aus) verweist der Prompt auf Based statt zu raten", () => {
    expect(googleSetupPrompt({ app: "Based", scopes: [], apis: ["People API"] })).toContain("ask me for it");
  });
});
