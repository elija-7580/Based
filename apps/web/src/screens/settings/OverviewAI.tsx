// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die AI-Zeilen der Übersicht (Modell und Freigaben). Eigene Datei, weil sie AI-Code mitbringen: Die Übersicht selbst
// öffnet auch ohne ihn (#1013).
import { BasedPicker } from "@based/ui/astryx";
import { useEffect, useSyncExternalStore } from "react";
import { aiConfig } from "../../chat/aiConfig.js";
import { ModelPicker } from "../../chat/ModelPicker.js";
import { PERMISSIONS } from "../../chat/permissionChoices.js";
import type { PermissionMode } from "@based/brain";
import { Row } from "./parts.js";

/** `onModelMissing`: Es ist kein Modell nutzbar. Die Übersicht stellt „Choose a model“ dann nach oben. */
export function OverviewAI({ onModelMissing }: { onModelMissing: (missing: boolean) => void }) {
  const config = aiConfig();
  const models = useSyncExternalStore(config.subscribe, config.getState);
  useEffect(() => { if (!models.loaded) void config.load(); }, [config, models.loaded]);
  const usable = config.models().some((m) => m.usable);
  const missing = models.loaded && !usable;
  useEffect(() => { onModelMissing(missing); }, [missing, onModelMissing]);
  return <>
    {usable ? <Row label="Chat model">
      <ModelPicker label="Chat model" testID="overview-model" config={config} short="name" />
    </Row> : null}
    <Row label="What Based may do alone" hint={PERMISSIONS.find((p) => p.mode === models.settings.permission)?.desc}>
      <BasedPicker label="What Based may do alone" brief value={models.settings.permission} testID="overview-permission"
        options={PERMISSIONS.map((p) => ({ id: p.mode, label: p.name, description: p.desc }))} onChange={(v) => config.setPermission(v as PermissionMode)} />
    </Row>
  </>;
}
