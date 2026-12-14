// Rückfragen und Hinweise als Based-Dialog statt als Systemdialog (früher tauri-plugin-dialog). Aufruf von überall
// (auch außerhalb von React, z. B. desktop.ts); gezeichnet wird in components/PromptHost.tsx.

export interface Prompt {
  id: number;
  kind: "message" | "ask";
  title: string;
  text: string;
  okLabel: string;
  cancelLabel: string;
  /** Dritte Wahl (z. B. „Discard“ beim Verlassen eines Entwurfs); antwortet mit "alt". */
  altLabel?: string;
  resolve: (answer: boolean | "alt") => void;
}

let next = 1;
let queue: readonly Prompt[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export const prompts = {
  subscribe(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; },
  /** Der vorderste offene Dialog (weitere warten dahinter). */
  current: (): Prompt | undefined => queue[0],
  settle(id: number, yes: boolean | "alt") {
    const p = queue.find((x) => x.id === id);
    if (!p) return;
    queue = queue.filter((x) => x.id !== id);
    emit();
    p.resolve(yes);
  },
};

function open(kind: Prompt["kind"], title: string, text: string, okLabel: string, cancelLabel: string, altLabel?: string): Promise<boolean | "alt"> {
  return new Promise((resolve) => {
    queue = [...queue, { id: next++, kind, title, text, okLabel, cancelLabel, ...(altLabel ? { altLabel } : {}), resolve }];
    emit();
  });
}

/** Hinweis mit einem Knopf. */
export async function showMessage(text: string, opts: { title: string; okLabel?: string }): Promise<void> {
  await open("message", opts.title, text, opts.okLabel ?? "OK", "");
}

/** Rückfrage; `true`, wenn bestätigt. */
export async function askUser(text: string, opts: { title: string; okLabel: string; cancelLabel?: string }): Promise<boolean> {
  return (await open("ask", opts.title, text, opts.okLabel, opts.cancelLabel ?? "Cancel")) === true;
}

/** Rückfrage mit drei Wegen (Audit A-R1): ok → "ok", dritte Wahl → "alt", Abbrechen/Esc → "cancel". */
export async function askThree(text: string, opts: { title: string; okLabel: string; altLabel: string; cancelLabel: string }): Promise<"ok" | "alt" | "cancel"> {
  const a = await open("ask", opts.title, text, opts.okLabel, opts.cancelLabel, opts.altLabel);
  return a === "alt" ? "alt" : a ? "ok" : "cancel";
}
