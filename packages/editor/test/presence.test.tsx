// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { peerCarets, peerName, peerTones, usePeers, type PagePeer, type PresenceMe } from "../src/blocks/realtime.js";
import type { PresenceChannel } from "../src/yjs/collab.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("nennt andere beim Namen und die eigenen Geräte nach dem Gerät", () => {
  const me = { person: "Ada", device: "Mac" };
  expect(peerName({ person: "Grace", device: "iPhone" }, me)).toBe("Grace");
  expect(peerName({ person: "Ada", device: "iPhone" }, me)).toBe("iPhone");
  expect(peerName({ device: "Chrome on Linux" }, me)).toBe("Chrome on Linux");
  // Eine ältere Version schickt nur `name`, eine ganz alte gar nichts
  expect(peerName({ name: "Someone" }, me)).toBe("Someone");
  expect(peerName({}, undefined)).toBe("Someone");
});

it("meldet je Gerät einmal, wer da ist, und wohin man springen kann", async () => {
  const states = new Map<number, Record<string, unknown>>([[1, { node: "ich" }]]);
  const listeners = new Set<() => void>();
  const change = () => act(async () => { for (const fn of listeners) fn(); });
  const presence = { clientID: 1, getStates: () => states, setLocalStateField: () => undefined, on: (_: string, fn: () => void) => listeners.add(fn), off: (_: string, fn: () => void) => listeners.delete(fn) } as unknown as PresenceChannel;
  let peers: PagePeer[] = [];
  const onPeers = (p: PagePeer[]) => { peers = p; }, show = vi.fn();
  const me: PresenceMe = { person: "Ada", device: "Mac" };
  const Probe = () => { usePeers(presence, me, show, onPeers); return null; };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  expect(peers).toEqual([]);
  states.set(2, { node: "g", person: "Grace", device: "Mac" });
  states.set(3, { node: "g", person: "Grace", device: "Mac", cursor: { block: "b1", from: 0, to: 0 } });
  states.set(4, { node: "a2", person: "Ada", device: "iPhone" });
  states.set(5, { node: "ich", person: "Ada", device: "Mac" });
  await change();
  expect(peers.map((p) => [p.name, !!p.show])).toEqual([["Grace", true], ["iPhone", false]]);
  peers[0]!.show!();
  expect(show).toHaveBeenCalledWith(3, "b1");
  states.delete(2); states.delete(3);
  await change();
  expect(peers.map((p) => p.name)).toEqual(["iPhone"]);
  await act(async () => root.unmount());
  expect(peers).toEqual([]);
  expect(listeners.size).toBe(0);
});

it("nennt der iPhone-Hülle nur Schreibmarken, die eine sind", () => {
  const states = new Map<number, Record<string, unknown>>([
    [1, { node: "ich", cursor: { block: "b", from: 1, to: 1 } }],
    [2, { node: "g", person: "Grace", cursor: { block: "b", from: 4, to: 2 } }],
    [3, { node: "h", person: "Heinz", cursor: null }],
    [4, { node: "i", cursor: { block: "b", from: -1, to: 2 } }],
    [5, { node: "j", cursor: { block: 7, from: 0, to: 0 } }],
    [6, { cursor: { block: "b", from: 0, to: 0 } }],
  ]);
  const found = peerCarets({ clientID: 1, getStates: () => states } as unknown as PresenceChannel, { device: "iPhone" });
  expect(found).toEqual([{ id: "2", name: "Grace", tone: peerTones(states).get("g"), block: "b", from: 4, to: 4 }]);
});

it("gibt fünf Geräten fünf verschiedene Farben, auf jedem Bildschirm dieselben", () => {
  const on = (nodes: string[]) => peerTones(new Map(nodes.map((node, i) => [i, { node }])));
  const five = on(["a", "b", "f", "k", "p"]);
  expect(new Set(five.values()).size).toBe(5);
  expect(on(["p", "k", "a", "f", "b", "a"])).toEqual(five);
  expect(on(["a", "b", "f", "k", "p", "q"]).size).toBe(6);
});
