// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { AgentSnapshot } from "@based/brain";
import { BasedPicker } from "@based/ui/astryx";
import { useNow } from "../home/hooks.js";

export function DevicePicker({ snap, value, onChange }: { snap: AgentSnapshot; value: string; onChange: (id: string) => void }) {
  const now = useNow(60_000);
  const devices = new Map<string, number>();
  for (const { data: d } of snap.devices ?? []) {
    devices.set(d.deviceID, Math.max(devices.get(d.deviceID) ?? 0, d.seenAt));
  }
  // A pinned device can disappear before the dialog opens. Never silently clear its assignment.
  if (value && !devices.has(value)) devices.set(value, 0);
  if (!devices.size) return null;
  const options = [{ id: "", label: "Automatic", description: "Use the usual runner for this workspace." }];
  for (const [id, seenAt] of devices) {
    const recent = Math.abs(now - seenAt) < 180_000;
    options.push({ id, label: id, description: recent ? "Recently active. Runs only here." : "No recent signal. Waits for this device." });
  }
  return <BasedPicker label="Device" options={options} value={value} defaultValue="" onChange={onChange} testID="agent-device" />;
}
