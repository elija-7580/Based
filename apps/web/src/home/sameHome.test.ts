// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { HomeProps } from "../screens/Home.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { sameHome } from "./sameHome.js";

const state: ShellState = { ready: true, outline: undefined, titles: new Map(), status: { state: "synced", persistent: true, canUndo: false, canRedo: false } };
const act = () => undefined;
const props: HomeProps = { client: {} as StoreClient, state, showDetails: false, onOpenPage: act, onNavigate: act, onNewPage: act };
const withState = (patch: Partial<ShellState>): HomeProps => ({ ...props, state: { ...state, ...patch } });

describe("Home zeichnet nur für das, was es zeigt", () => {
  it("nicht für Sync-Stand, Chats, Dateien und Hinweise", () => {
    expect(sameHome(props, { ...props })).toBe(true);
    expect(sameHome(props, withState({ status: { ...state.status, state: "syncing", canUndo: true } }))).toBe(true);
    expect(sameHome(props, withState({ chats: [], notice: { id: 1, message: "x" } }))).toBe(true);
  });

  it("für Titel, Agenten, Schreibschutz und jede andere Eigenschaft", () => {
    expect(sameHome(props, withState({ titles: new Map([["a", "A"]]) }))).toBe(false);
    expect(sameHome(props, withState({ ready: false }))).toBe(false);
    expect(sameHome(props, withState({ agents: {} as NonNullable<ShellState["agents"]> }))).toBe(false);
    expect(sameHome(props, withState({ status: { ...state.status, state: "readonly" } }))).toBe(false);
    expect(sameHome(props, { ...props, onNewPage: () => undefined })).toBe(false);
    expect(sameHome(props, { ...props, onQuickFind: act })).toBe(false);
  });
});
