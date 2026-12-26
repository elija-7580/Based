// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein offenes Artefakt in der iPhone-App: Name, Zurück und alle Knöpfe stehen in der Leiste von iOS (nativeBars.ts), ihre
// Auswahlen in Menüs und Blättern. Das Artefakt selbst bleibt, wo es war: in seinem abgeschirmten Rahmen im Web
// (chat/ArtifactPreview.tsx). Es läuft in keiner anderen Ansicht, und die Hülle sieht seinen Inhalt nicht.
import { BasedIconButton, type BasedMenuItem } from "@based/ui/astryx";
import { useState } from "react";
import { Icon, type IconName } from "../icons.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useNativePicks } from "./nativeForm.js";

export interface ArtifactChoice { label: string; detail?: string; on?: true; run: () => void }

export function NativeArtifactBar({ title, close, buttons, more, artifacts, versions }: {
  title: string; close: () => void; /** Was man oft braucht: als Zeichen neben „More“. */ buttons: readonly { label: string; icon: IconName; disabled?: boolean; run: () => void }[];
  more: readonly BasedMenuItem[]; /** Die anderen dieses Gesprächs. */ artifacts: readonly ArtifactChoice[]; versions: readonly ArtifactChoice[];
}) {
  const [open, setOpen] = useState<"artifacts" | "versions">();
  const choices = open === "artifacts" ? artifacts : versions;
  useNativePicks(open ? { id: "artifact-" + open, title: open === "artifacts" ? "Artifacts" : "Version history", sections: [{ choices: choices.map((c) => ({ ...c, symbol: open === "artifacts" ? "doc.richtext" : "clock.arrow.circlepath" })) }] } : undefined, () => setOpen(undefined));
  const lists: BasedMenuItem[] = [
    ...(artifacts.length > 1 ? [{ label: "Artifacts…", onSelect: () => setOpen("artifacts") }] : []),
    ...(versions.length > 1 ? [{ label: "Version history…", onSelect: () => setOpen("versions") }] : []),
  ];
  return <>
    <span hidden data-native-title={title} />
    <span className="artifact-back" data-native-back=""><BasedIconButton label="Close artifact" testID="artifact-close" icon={<Icon name="close" />} onClick={close} /></span>
    <AreaActions more={[...lists, ...(lists.length && more.length ? [{}] : []), ...more]}>
      {buttons.map((b) => <BasedIconButton key={b.label} label={b.label} icon={<Icon name={b.icon} />} {...(b.disabled ? { disabled: true } : {})} onClick={() => b.run()} />)}
    </AreaActions>
  </>;
}
