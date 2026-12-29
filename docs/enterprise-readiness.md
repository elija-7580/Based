# Enterprise readiness — one Based, from personal work to companies

Updated: 2026-12-29. Tracking epic: [#726](https://github.com/elija-7580/Based/issues/726).

## Product direction

Based should remain useful to one person with no company setup, then grow with
their work: private life → freelance/customer relationships → founder/team →
small-business operating system → enterprise deployment. Do not ship a separate
CRM or force the enterprise administration model on personal users. Build one
model for people, companies, workspaces, projects and tasks, with explicitly
scoped ownership, connections and permissions.

Macro is the closest direct competitor, not a design specification. Its
[product](https://macro.com/), [CRM](https://macro.com/crm) and
[pricing](https://macro.com/pricing) position communication, CRM, work and
agents in one context; its existing commercial offering sets expectations
around company identity, support, deployment and security. Based should compete
on its personal-first entry, portable data, self-hosting, existing IMAP/CalDAV
breadth, model choice and accountable agent actions. None of those advantages
substitutes for a working, secure organization boundary.

## Development order

The linked issues carry implementation details and acceptance criteria. P0 is
the foundation; P1 is the pilot; P2 is the enterprise release gate. Do not mark
later gates complete because a screen or single-user demo exists.

| Phase | Work | Exit criteria |
| --- | --- | --- |
| P0 — identity and isolation | #728 workspace boundary; #729 roles and permissions; #731 per-member connections | Two organizations and a personal workspace can coexist on one installation without record, cache, search, export, credential, session or agent-context leakage. Revoked access is rejected across clients and server. |
| P0 — safe agent execution | #730 org policies, approvals and execution identity; reuse #634 and #695 | Approvals and underlying tool calls enforce authorized scope at execution time, including background actions and expired permissions. Sensitive actions are attributable and reviewable. |
| P0 — trusted CRM data | #727 authorized email/calendar-derived CRM; coordinate #588, #589, #629 | Suggested people/companies/activities have source provenance and an explicit review path; duplicate handling, permission changes, disconnects and deletion are tested. Private conversations are never ingested into company context implicitly. |
| P1 — daily work loop | #732 CRM → project → task; #734 sales/operations views | A pilot organization can move an incoming lead through opportunity, follow-up, project delivery and reporting in one workspace without re-entering data. Forecast totals are traceable. |
| P1 — adoption | #735 migration and export; #737 progressive onboarding | Personal, freelance/founder and team paths work without mandatory CRM/enterprise setup. Import previews, deduplication, rollback/retry and export are verified against representative datasets. |
| P1 — reliable business pilot | #733 multi-device, reliability, backup/restore | Real accounts/devices and a representative multi-user pilot complete the day-to-day workflow; backup/restore, retry/recovery and isolation tests pass. Operational/runbook evidence exists. |
| P2 — enterprise governance | #736 lifecycle, audit, retention; coordinate #598, #599 | Verified identity lifecycle, audit/export, retention/deletion, access review, operational documentation and incident/restore procedures. Commercial/security commitments are reviewed separately; only advertise what is demonstrated. |

Critical path: #728 → #729 and #731 → #730 → #727 (plus #629 for Microsoft 365)
→ #732 → #733. Scale and reliability work (#578, #600, #620, #628, #667)
and collaboration (#641, #692) can proceed where they have bounded interfaces.

## Release rules

- Every new record must fit the existing additive data format and sync contract;
  keep old personal workspaces readable. Do not silently transfer ownership or
  secrets when someone joins an organization.
- Enforce permission decisions server-side, for direct APIs, search, files,
  previews, sync, exports, AI context and connector actions. Add negative tests,
  not only positive UI tests.
- Prefer small, shippable steps, with explicit rollback and observability. Keep
  organization controls out of the default personal experience.
- Treat "business pilot" as a separately verified state, not an enterprise claim.
  Before calling Based enterprise-ready, complete the governance and assurance
  gates, run representative real-world pilots, and document deployment,
  support, contractual and security responsibilities.
- Product and website state should agree: distinguish present beta capabilities,
  limited team testing and the target product. No promised dates, compliance
  badges or support SLAs until approved and evidenced.

## What success looks like

A personal user can organize their own life on a Mac. A freelancer can follow
customers and projects with the same data model. A founder can invite colleagues
into a work workspace while retaining a separate private space. A company
can manage sales and delivery, with independently connected accounts and
reviewable agents. Enterprise readiness means that this same workflow is
enforceably isolated, administrable, reliable, recoverable and supportable —
not just that the CRM has more features.
