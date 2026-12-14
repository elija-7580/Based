// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste des Bereichs Drive (Aufbau wie Macro, 11.12.2026): Ansichten und die Ordner der obersten Ebene stehen in der
// Seitenleiste der Hülle (shell/areaSidebar.tsx) statt des Seitenbaums. Der Zustand bleibt in der Adresse (drive/route.ts).
import { driveIndex, drivePath, type DriveSnapshot } from "@based/core";
import { BasedIconButton, BasedNavRow } from "@based/ui/astryx";
import { useMemo } from "react";
import { Icon } from "../icons.js";
import { AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import { driveSidebar } from "./model.js";
import type { DriveRoute } from "./route.js";

export function DriveSidebar({ snap, route, at, onNavigate, onNewFolder, google, onLibrary }: {
  /** Zurück zu den Seiten der Library (Drive ist ein Teil davon). */
  onLibrary?: (() => void) | undefined;
  snap: DriveSnapshot | undefined;
  route: DriveRoute;
  /** Ordner, in dem die offene Datei oder der offene Ordner liegt (für die Markierung). */
  at?: string | undefined;
  onNavigate: (r: DriveRoute) => void;
  onNewFolder?: () => void;
  /** Verbundene Ablagen (Marktplatz): Google Drive. `connected` steuert die Beschriftung, Klick führt zu Connections. */
  google?: { connected: boolean; onOpen: () => void } | undefined;
}) {
  const ix = useMemo(() => (snap ? driveIndex(snap) : undefined), [snap]);
  const data = useMemo(() => (snap && ix ? driveSidebar(snap, ix) : undefined), [snap, ix]);
  const here = at ?? route.folder;
  // Markiert ist der Ordner der obersten Ebene, in dem man gerade steht.
  const top = here && ix ? drivePath(ix, here)[0]?.id : undefined;
  const view = route.file || here ? undefined : (route.view ?? "drive");
  return (
    <AreaSidebar label="Drive">
      {/* Drive ist ein Teil der Library (13.12.2026): von hier zurück zu den Seiten. */}
      {onLibrary ? (
        <AreaSection label="Library">
          <BasedNavRow label="Pages" icon={<Icon name="library" size={16} />} onClick={onLibrary} testID="drive-nav-pages" />
        </AreaSection>
      ) : null}
      <AreaSection label="Drive">
        <BasedNavRow label="My Drive" icon={<Icon name="drive" size={16} />} current={view === "drive"} onClick={() => onNavigate({ name: "drive" })} testID="drive-nav-drive" />
        <BasedNavRow label="Recent" icon={<Icon name="history" size={16} />} current={view === "recent"} onClick={() => onNavigate({ name: "drive", view: "recent" })} testID="drive-nav-recent" />
        <BasedNavRow label="Starred" icon={<Icon name="star" size={16} />} {...(data?.starred ? { count: data.starred } : {})} current={view === "starred"} onClick={() => onNavigate({ name: "drive", view: "starred" })} testID="drive-nav-starred" />
        <BasedNavRow label="Trash" icon={<Icon name="trash" size={16} />} {...(data?.trash ? { count: data.trash } : {})} current={view === "trash"} onClick={() => onNavigate({ name: "drive", view: "trash" })} testID="drive-nav-trash" />
      </AreaSection>
      <AreaSection label="Folders" action={onNewFolder ? <BasedIconButton label="New folder" icon={<Icon name="plus" size={16} />} onClick={onNewFolder} testID="drive-nav-new-folder" /> : undefined}>
        {data?.folders.map((f) => (
          <BasedNavRow key={f.id} label={f.name} icon={<Icon name="folder" size={16} />} {...(f.count ? { count: f.count } : {})} current={top === f.id} onClick={() => onNavigate({ name: "drive", folder: f.id })} />
        ))}
        {data && data.folders.length === 0 ? <p className="t-desc area-section-note">No folders yet</p> : null}
      </AreaSection>
      {google ? (
        <AreaSection label={google.connected ? "Connected" : "Connect"}>
          <BasedNavRow label="Google Drive" icon={<Icon name={google.connected ? "drive" : "plus"} size={16} />} onClick={google.onOpen} testID="drive-nav-google" />
        </AreaSection>
      ) : null}
    </AreaSidebar>
  );
}
