// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

let port: MessagePort | undefined;
const waiting: (() => void)[] = [];

/**
 * Wartet, bis die schon eingetroffenen Nachrichten dran waren. Eine Nachricht an sich selbst reiht sich hinter ihnen ein;
 * `setTimeout(0)` täte das auch, wartet aber nach einigen Runden je 4 ms.
 */
export function nextMessage(): Promise<void> {
  // Node (Tests): ein offener Kanal hielte den Prozess am Leben.
  const immediate = (globalThis as { setImmediate?: (fn: () => void) => unknown }).setImmediate;
  if (immediate) return new Promise((resolve) => { immediate(resolve); });
  if (!port) {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => waiting.shift()?.();
    port = channel.port2;
  }
  const to = port;
  return new Promise((resolve) => { waiting.push(resolve); to.postMessage(0); });
}
