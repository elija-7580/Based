// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Die Aufzählungen des Datenmodells (schema.ts baut daraus die Prüfungen). Eigene Datei ohne zod: wer nur die Werte
// braucht, lädt das Schema nicht mit.
export const ENUMS = {
  BlockType: ["audio", "bookmark", "breadcrumb", "bulletedList", "button", "callout", "code", "column", "columnList", "databaseInline", "databasePage", "divider", "embed", "equation", "file", "heading1", "heading2", "heading3", "heading4", "image", "linkToPage", "meeting", "meetingSection", "numberedList", "page", "pdf", "quote", "syncedBlock", "table", "tableOfContents", "tableRow", "text", "todo", "toggle", "transcript", "video"],
  PropertyType: ["button", "checkbox", "createdBy", "createdTime", "date", "email", "files", "formula", "lastEditedBy", "lastEditedTime", "multiSelect", "number", "person", "phone", "place", "relation", "rollup", "select", "status", "text", "title", "uniqueID", "url", "verification"],
  ViewType: ["board", "calendar", "chart", "dashboard", "feed", "form", "gallery", "list", "map", "table", "timeline"],
  FilterOp: ["after", "before", "contains", "endsWith", "equals", "greater", "greaterOrEqual", "isEmpty", "isNotEmpty", "less", "lessOrEqual", "notContains", "notEquals", "onOrAfter", "onOrBefore", "startsWith", "within"],
  TColor: ["blue", "blueBackground", "brown", "brownBackground", "default", "gray", "grayBackground", "green", "greenBackground", "orange", "orangeBackground", "pink", "pinkBackground", "purple", "purpleBackground", "red", "redBackground", "yellow", "yellowBackground"],
  NumberFormat: ["dollar", "euro", "franc", "lira", "number", "numberWithCommas", "percent", "pound", "real", "ruble", "rupee", "won", "yen", "yuan"],
  CalculationType: ["average", "checked", "countAll", "countEmpty", "countNotEmpty", "countUnique", "countValues", "dateRange", "earliest", "latest", "max", "median", "min", "none", "percentChecked", "percentEmpty", "percentNotEmpty", "percentUnchecked", "range", "showOriginal", "sum", "unchecked"],
  Combinator: ["and", "or"],
  RelativeDate: ["nextMonth", "nextWeek", "nextYear", "pastMonth", "pastWeek", "pastYear", "today", "tomorrow", "yesterday"],
  OpenMode: ["centerPeek", "fullPage", "sidePeek"],
  ChartKind: ["area", "bar", "donut", "horizontalBar", "line", "number", "pie"],
  ChartAggregate: ["average", "count", "max", "median", "min", "sum"],
  ChartDateBucket: ["day", "month", "quarter", "week", "year"],
  ButtonActionKind: ["addPage", "confirm", "insertBlocks", "openAdded", "openPage", "openURL"],
  MeetingSectionKind: ["notes", "summary"],
  CardSize: ["large", "medium", "small"],
  DateGrouping: ["day", "month", "relative", "week", "year"],
  PageFont: ["default", "mono", "serif"],
  AudioTrackRole: ["microphone", "mixed", "system", "upload"],
  // BSD-522: Herkunft einer Seite (nur TS-Stack).
  PageOrigin: ["ai", "human", "mixed", "reviewed"],
  // `property` gibt es nur im TS-Stack (BSD-30, ADR 0014); die eingefrorene Swift-App kennt die Art nicht.
  RecordKind: ["block", "database", "view", "workspace", "property"],
  PropertyValueCase: ["checkbox", "date", "email", "files", "multiSelect", "number", "person", "phone", "place", "relation", "select", "status", "text", "uniqueID", "url"],
  CardCoverCase: ["none", "pageContent", "pageCover", "pageIcon", "property"],
} as const;
