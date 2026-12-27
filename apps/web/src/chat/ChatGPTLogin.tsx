// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState } from "react";
import { BasedButton } from "@based/ui/astryx";
import type { CodingClient } from "@based/brain";
import { openExternal } from "../desktop.js";
import { copyText } from "../shell/copyText.js";
import { CHATGPT_DEVICE_URL } from "../shell/support.js";

type Target = CodingClient["opts"] & { account?: string };
async function request(target: Target, action: "start" | "poll" | "cancel", ticket?: string, signal?: AbortSignal) {
  const response = await (target.fetch ?? fetch)(target.url.replace(/\/+$/, "") + (target.account ? "/coding/accounts/" + encodeURIComponent(target.account) + "/login" : "/coding/chatgpt/login"), {
    method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
    headers: { Authorization: "Bearer " + target.token, "Content-Type": "application/json" },
    body: JSON.stringify({ action, ticket }), signal: signal ?? null,
  });
  if (!response.ok) throw response.status;
  return await response.json() as { code?: string; ticket?: string; state?: string };
}

// The ticket and device code live only in this dialog. Disconnecting or changing
// servers cancels the original grant using the original connection.
export function ChatGPTLogin({ target, local, onReady }: { target: Target; local: boolean; onReady: () => void }) {
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | undefined>(undefined);
  const stop = () => {
    current.current?.abort();
    current.current = undefined;
    setBusy(false);
    setCode("");
    setMessage("");
  };
  useEffect(() => {
    stop();
    return () => current.current?.abort();
  }, [target.url, target.token]);
  async function start() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    const signal = controller.signal;
    setBusy(true);
    setMessage("");
    let ticket: string | undefined;
    let timer: ReturnType<typeof setTimeout>;
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      if (ticket) void request(target, "cancel", ticket).catch(() => {});
    }, { once: true });
    const fail = (error?: unknown) => {
      if (signal.aborted) return;
      stop();
      setMessage(error === 404 ? "Update your Based server to use browser sign-in." :
        error === 409 ? "Check for another sign-in window or an existing account." :
        "Sign-in stopped. Check your connection and try again.");
    };
    const poll = async () => {
      const result = await request(target, "poll", ticket, signal);
      if (signal.aborted) return;
      if (result.state === "complete") {
        ticket = undefined;
        stop();
        onReady();
      } else if (result.state === "waiting") timer = setTimeout(() => void poll().catch(fail), 2000);
      else fail();
    };
    try {
      const result = await request(target, "start", undefined, signal);
      if (signal.aborted) return;
      ticket = result.ticket;
      if (!ticket || !result.code || !/^[A-Z0-9]{3,6}-[A-Z0-9]{3,6}$/.test(result.code)) return fail();
      setCode(result.code);
      timer = setTimeout(() => void poll().catch(fail), 2000);
    } catch (e) { fail(e); }
  }
  return <>
    <p className="t-desc">{code ? "Enter this one-time code only at auth.openai.com. This window updates automatically."
      : local ? "Sign in to ChatGPT on this Mac." : "Your ChatGPT program on the server handles sign-in for your own use."}</p>
    {code && <code className="ai-command">{code}</code>}
    <div className="ai-actions">
      {code ? <BasedButton variant="primary" label="Copy code and open OpenAI" onClick={() => {
        void openExternal(CHATGPT_DEVICE_URL).catch(() => setMessage("Open https://auth.openai.com/codex/device in your browser."));
        void copyText(code).then(ok => { if (!ok) setMessage("Select the code above and copy it manually."); });
      }} /> : <BasedButton variant="primary" label={local ? "Sign in with ChatGPT" : "Sign in on server"} busy={busy} onClick={() => void start()} />}
      {busy && <BasedButton label="Cancel sign-in" variant="ghost" onClick={stop} />}
    </div>
    {message && <p className="t-desc" role="status">{message}</p>}
  </>;
}
