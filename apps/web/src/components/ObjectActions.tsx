// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { BasedDialog } from "@based/ui/astryx";
import { registerCapabilities } from "../shell/capabilities.js";
import type { ObjectRef } from "../shell/objects.js";
import type { StoreClient } from "../worker/client.js";
import { Connected } from "./Connected.js";
import { ViewBoundary } from "../shell/ViewBoundary.js";

export function ObjectActions({ client }: { client: StoreClient }) {
  const [ref, show] = useState<ObjectRef>();
  useEffect(() => registerCapabilities(show), []);
  if (!ref) return null;
  const close = () => show(undefined);
  return (
    <ViewBoundary area="ObjectActions" close={close}>
      <BasedDialog open onClose={close} title={client.getState().titles.get(ref.id) || ref.type}>
        <Connected key={ref.id} id={ref.id} client={client} />
      </BasedDialog>
    </ViewBoundary>
  );
}
