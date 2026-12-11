// @based/server – TS-based-server (Phase 3, BSD-158): Sync v2, MCP. Der Swift-based-server bleibt bis zur
// Ablösung im Einsatz (ADR 0011, Strangler); beide sprechen dasselbe Protokoll auf demselben Dateiformat.
import { SYNC_PROTOCOL_VERSION } from "@based/sync";

export function health(): { ok: true; protocol: number } {
  return { ok: true, protocol: SYNC_PROTOCOL_VERSION };
}

export { createApp, type App, type AppOptions } from "./app.js";
export { SyncService, decodePush, BadRequest, type PullPage, type PushReply, type WireDeletion } from "./sync.js";
export { createMcpServer } from "./mcp.js";
export { Pages } from "./pages.js";
export { Router } from "./router.js";
export { createLogger, silentLogger, type Logger } from "./log.js";
export { ShareService } from "./share.js";
export { SandboxManager, DockerSandboxProvider, LocalSandboxProvider, SandboxEnvironmentPolicy } from "./sandbox.js";
export { localPaths, newLocalToken, removeLocalDiscovery, writeLocalDiscovery, type LocalDiscovery } from "./local.js";
// Mail (docs/mail.md): IMAP/SMTP im Server, Routen /mail/v1, `app.mail` erfüllt `MailApi` aus @based/brain/mail.
export { MailService, createMailService, registerMailRoutes, createImapSmtpTransport, FakeMailTransport, FakeMailbox, MailTransportError, type MailAppOptions, type MailServiceOptions, type MailTransport, type MailSession, type MailCredentials, type OutgoingMail, type RemoteEnvelope, type RemoteFolder, type RemoteFolderStatus } from "./mail/index.js";
