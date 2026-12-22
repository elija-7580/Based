// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { MailSendInput } from "./types.js";

export type DeliveryState = "queued" | "sending" | "sent" | "failed" | "uncertain" | "cancelled";
export type DeliveryTiming = { zone: string } & ({ at: number } | { delay: 10 | 30 });
export interface DeliveryRequest {
  id: string;
  timing: DeliveryTiming;
  input: MailSendInput;
}
export interface DeliveryEntry {
  id: string;
  accountId: string;
  at: number;
  zone: string;
  state: DeliveryState;
  subject: string;
  recipients: number;
  first: string;
  files: number;
  reason?: string;
}
export interface MailDeliveryApi {
  enqueue(request: DeliveryRequest): Promise<DeliveryEntry>;
  list(): Promise<DeliveryEntry[]>;
  cancel(id: string): Promise<void>;
  copy(id: string): Promise<MailSendInput>;
  /** Eine nicht gesendete Nachricht (`failed`) unverändert noch einmal senden, mit wenigen Sekunden zum Abbrechen. Ältere Server kennen das nicht. */
  retry?(id: string): Promise<DeliveryEntry>;
  /** Hinweis auf eine gescheiterte oder ungewisse Zustellung abhaken (wird `cancelled`; der Text bleibt als Kopie). */
  dismiss?(id: string): Promise<void>;
}
