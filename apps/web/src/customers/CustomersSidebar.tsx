// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste des Bereichs Customers (Elija 11.12.2026: jede Ansicht hat ihre eigene Leiste, wie Macro): Listen und
// Pipelines. Steht in der Seitenleiste der Hülle (shell/areaSidebar.tsx), auf der Liste wie auf der Seite einer
// Firma oder Person.
import { COMPANIES_BLOCK_ID, PEOPLE_BLOCK_ID } from "@based/brain/crm";
import { BasedIconButton, BasedNavRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import type { Route } from "../shell/router.js";
import type { CustomersOverview } from "../worker/customers.js";
import { viewFor, type ListName } from "./model.js";

export function CustomersSidebar({ data, titles, list, pipelineID, followUps, onNavigate, onNewPipeline }: {
  data: CustomersOverview | undefined;
  titles: ReadonlyMap<string, string>;
  /** Die gezeigte Liste; auf der Seite einer Firma oder Person die Liste, zu der sie gehört. */
  list: ListName;
  pipelineID?: string | undefined;
  followUps?: number | undefined;
  onNavigate: (r: Route) => void;
  onNewPipeline?: (() => void) | undefined;
}) {
  const go = (to: ListName, id?: string) => { const view = viewFor(to, id); onNavigate({ name: "customers", ...(view ? { view } : {}) }); };
  const live = <T extends { archived?: boolean }>(rows: readonly T[] | undefined) => rows?.filter((r) => !r.archived).length ?? 0;
  const pipelines = data?.pipelines ?? [];
  // „People“ heißt schon der Bereich in der Zeile darüber; die Liste mit allen heißt deshalb „All people“. Ein eigener Name bleibt.
  const ownName = titles.get(PEOPLE_BLOCK_ID);
  const peopleName = !ownName || ownName === "People" ? "All people" : ownName;
  return (
    <AreaSidebar label="People">
      <AreaSection label="Contacts">
        <BasedNavRow label={peopleName} icon={<Icon name="teamspace" size={16} />} count={live(data?.people)} current={list === "people"} onClick={() => go("people")} testID="customers-nav-people" />
        <BasedNavRow label={titles.get(COMPANIES_BLOCK_ID) || "Companies"} icon={<Icon name="buildings" size={16} />} count={live(data?.companies)} current={list === "companies"} onClick={() => go("companies")} testID="customers-nav-companies" />
      </AreaSection>
      <AreaSection label="Sales">
        <BasedNavRow label="Follow-ups" icon={<Icon name="flag" size={16} />} {...(followUps ? { count: followUps } : {})} current={list === "sales"} onClick={() => go("sales")} testID="customers-nav-sales" />
      </AreaSection>
      <AreaSection label="Pipelines" action={onNewPipeline ? <BasedIconButton label="New pipeline" icon={<Icon name="plus" size={16} />} onClick={onNewPipeline} /> : undefined}>
        {pipelines.length === 0
          ? <BasedNavRow label="Pipelines" icon={<Icon name="board" size={16} />} current={list === "pipelines"} onClick={() => go("pipelines")} testID="customers-nav-pipelines" />
          : pipelines.map((p, i) => (
            <BasedNavRow key={p.id} label={p.name} icon={<Icon name="board" size={16} />} current={list === "pipelines" && (pipelineID ? pipelineID === p.id : i === 0)} onClick={() => go("pipelines", p.id)} {...(i === 0 ? { testID: "customers-nav-pipelines" } : {})} />
          ))}
      </AreaSection>
    </AreaSidebar>
  );
}
