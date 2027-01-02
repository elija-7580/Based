// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Eigene Datei, damit json.ts ohne zod auskommt: Das Startskript braucht nur Vergleich und Serialisierung.
import { z } from "zod";
import type { JSONValue } from "./json.js";

export const jsonValue: z.ZodType<JSONValue> = z.lazy(() =>
  z.union([z.null(), z.boolean(), z.number(), z.string(), z.array(jsonValue), z.record(z.string(), jsonValue)]),
);
