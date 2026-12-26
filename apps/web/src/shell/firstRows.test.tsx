// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { useFirstRows, VirtualList } from "@based/ui";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";

const setup = () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  return { host, draw: (el: React.ReactNode) => flushSync(() => root.render(el)), end: () => { root.unmount(); host.remove(); } };
};
function Rows({ count, whole }: { count: number; whole?: boolean }) {
  const n = useFirstRows(count, 32, whole);
  return <>{Array.from({ length: n }, (_, i) => <i key={i} />)}</>;
}
const FIRST = Math.ceil(window.innerHeight / 32) + 1;

test("zuerst nur, was ins Fenster passt, nach dem ersten Bild alle", async () => {
  const { host, draw, end } = setup();
  try {
    draw(<Rows count={0} />);
    await new Promise((r) => setTimeout(r, 60));
    draw(<Rows count={200} />); // die Daten kommen erst später
    expect(host.children).toHaveLength(FIRST);
    await vi.waitFor(() => expect(host.children).toHaveLength(200));
    draw(<Rows count={300} />);
    expect(host.children).toHaveLength(300);
  } finally { end(); }
});

test("eine kurze Liste und eine mit gewählter Zeile stehen sofort ganz da", () => {
  const { host, draw, end } = setup();
  try {
    draw(<Rows count={FIRST} />);
    expect(host.children).toHaveLength(FIRST);
    draw(<Rows key="b" count={200} whole />);
    expect(host.children).toHaveLength(200);
  } finally { end(); }
});

test("die virtualisierte Liste holt den Vorrat erst nach dem ersten Bild", async () => {
  const { host, draw, end } = setup();
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(640);
  try {
    draw(<VirtualList count={5000} rowHeight={32} rowKey={String} renderRow={(i) => <b>{i}</b>} overscan={12} />);
    expect(host.querySelectorAll("b").length).toBeLessThanOrEqual(FIRST);
    expect(host.querySelectorAll("b").length).toBeGreaterThanOrEqual(20);
    await vi.waitFor(() => expect(host.querySelectorAll("b")).toHaveLength(33));
  } finally { height.mockRestore(); end(); }
});
