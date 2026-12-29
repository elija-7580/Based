// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { initialSnapshot, type Kind, type Source } from "../worker/initialSnapshot.js";

export function useSnapshot(client: Source | undefined, kind: Kind, needed: boolean) {
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState<Source>();
  useEffect(() => {
    setFailed(undefined);
    if (!client || !needed) return;
    let active = true;
    void initialSnapshot(client, kind).catch(() => { if (active) setFailed(client); });
    return () => { active = false; };
  }, [client, kind, needed, attempt]);
  if (!needed || !client || failed !== client) return null;
  return <LoadFailure label={kind === "drive" ? "Drive" : "agent requests and activity"} retry={() => retry((n) => n + 1)} />;
}

export function LoadFailure({ label, retry }: { label: string; retry: () => void }) {
  return (
    <section className="load-failure" role="alert">
      <p className="t-desc">Could not load {label}.</p>
      <BasedButton label="Try again" onClick={retry} />
    </section>
  );
}
