// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Run inside the Based container. Do not accept arbitrary hosts or echo responses.
import { pathToFileURL } from "node:url";

function localReader({ BASED_PORT = "8787", BASED_TOKEN }, request) {
  if (!BASED_TOKEN || !/^\d{1,5}$/.test(BASED_PORT) || +BASED_PORT < 1 || +BASED_PORT > 65535)
    throw Error("Missing server configuration");
  return async path => {
    const response = await request("http://127.0.0.1:" + BASED_PORT + path, {
      redirect: "error", headers: { Authorization: "Bearer " + BASED_TOKEN }, signal: AbortSignal.timeout(10000),
    });
    if (path === "/local/transcribe" && response.status === 404) return undefined;
    if (!response.ok) throw Error("Server check failed");
    return response.json();
  };
}

// Read configuration only, without uploading audio or invoking the model.
export async function checkVoice(env, request = fetch) {
  const data = await localReader(env, request)("/local/transcribe");
  if (data === undefined) return { configured: false, wavReady: false, recordingReady: false };
  const engineInstalled = data?.engineInstalled, modelInstalled = data?.model?.installed, decoder = data?.decoder;
  if (data?.engine !== "whisper.cpp" || [engineInstalled, modelInstalled, decoder, data.ready].some(flag => typeof flag !== "boolean"))
    throw Error("Incomplete transcription status");
  const wavReady = data.ready && engineInstalled && modelInstalled;
  return { configured: true, engineInstalled, modelInstalled, decoder, wavReady, recordingReady: wavReady && decoder };
}

export async function checkPersonal(env, request = fetch) {
  const read = localReader(env, request);
  const info = await read("/server/info");
  const report = {
    protocol: Number.isInteger(info.protocol) ? info.protocol : null,
    pairing: info.capabilities?.pairing === 1,
    googleTools: info.capabilities?.googleWorkspace === 1,
    rankAgentFacts: info.capabilities?.agentMemoryVectors === true,
  };
  const checks = [
    ["devices", "/devices", data => {
      const clients = data.devices.filter(d => !d.scope);
      const now = Date.now();
      return { registered: clients.length, seenLastDay: clients.filter(d => d.lastSeenAt <= now && d.lastSeenAt > now - 86400000).length };
    }],
    ["agents", "/agents/v1/providers", data => ({ executes: data.executes === true, modelReady: data.model?.ready === true })],
    ["vectors", "/local/brain", data => ({ ready: data.ready === true, pending: Number.isInteger(data.pending) ? data.pending : null })],
    ["mail", "/mail/v1/accounts", data => ({
      connected: data.accounts.filter(a => a.state === "connected").length,
      googleConnected: data.accounts.filter(a => a.auth === "google" && a.state === "connected").length,
      reconnect: data.accounts.filter(a => a.state === "reconnect").length,
      paused: data.accounts.filter(a => a.state === "paused").length,
    })],
    ["contacts", "/contacts/v1/sync", data => ({
      withGmail: data.accounts.filter(a => a.gmailAccountID).length,
      enabled: data.accounts.filter(a => a.enabled).length, errors: data.accounts.filter(a => a.error).length,
    })],
    ["calendar", "/calendar/v1/accounts", data => ({ configured: data.accounts.length })],
  ];
  for (const [key, path, project] of checks) {
    try { report[key] = project(await read(path)); }
    catch { report[key] = null; }
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const voiceOnly = process.argv[2] === "--voice-only";
    if (process.argv.length > 2 && (!voiceOnly || process.argv.length !== 3)) {
      throw Error("Unknown option");
    }
    const result = voiceOnly ? await checkVoice(process.env) : await checkPersonal(process.env);
    console.log(JSON.stringify(result, null, 2));
    if (voiceOnly ? !result.recordingReady : Object.values(result).includes(null)) process.exitCode = 2;
  } catch {
    console.error("Based could not read the local server status. Check the service and owner configuration.");
    process.exitCode = 1;
  }
}
