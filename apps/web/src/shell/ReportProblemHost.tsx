// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Suspense, useSyncExternalStore } from "react";
import { ReportProblemDialog } from "../components/viewParts.js";
import { PartLoading } from "./part.js";
import { closeReport, reportUI } from "./reportUI.js";
import { ViewBoundary } from "./ViewBoundary.js";

const isOpen = () => reportUI.get().phase !== "idle";

/** „Report a problem“ hängt immer mit in der Hülle. Fehlt sein Code, stört das erst, wenn jemand den Dialog öffnet. */
export function ReportProblemHost({ onOpenDiagnostics }: { onOpenDiagnostics: () => void }) {
  const open = useSyncExternalStore(reportUI.subscribe, isOpen);
  return <ViewBoundary area="ReportProblemDialog" quiet={!open} reset={open} close={closeReport} noReport>
    <Suspense fallback={open ? <PartLoading /> : null}><ReportProblemDialog onOpenDiagnostics={onOpenDiagnostics} /></Suspense>
  </ViewBoundary>;
}
