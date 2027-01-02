// @based/core – plattformfreier Kern (Datenmodell, Abfragen, Formeln, HLC …). Siehe ADR 0011.
export const CORE_VERSION = "0.0.0";

export * from "./json.js";
export { jsonValue } from "./json-schema.js";
export * as schema from "./model/schema.js";
export { ENUMS } from "./model/enums.js";
export { KNOWN_KEYS } from "./model/schema.js";
export * from "./model/records.js";
export { fastBlock, type SharedStrings } from "./model/fast-block.js";
// BSD-522: Herkunft pro Seite und Block (Regeln; Datenfelder in model/schema.ts).
export { AUTHOR_KINDS, PAGE_ORIGINS, ProvenanceError, authorID, authorKindOf, checkOriginChange, contentChanged, isPageOrigin, originAfterEdit, type Actor, type Author, type AuthorKind, type PageOrigin } from "./model/provenance.js";
export { AGENT_PERSON, SQUAD_PERSON, agentPerson, formGuest, personLabel, personRef, setPersonDirectory, squadPerson, type PersonRef } from "./model/people.js";
export { mergeBlockEdit, mergeText } from "./store/merge-edit.js";
export { alignTextUnits, arrivedText, mergeConcurrentBlock, mergeConcurrentText, textDistance } from "./store/merge-concurrent.js";
export { listedIDs, mergeConcurrentRecord, sharedBase } from "./store/merge-records.js";
export { applyProvenance, setPageOrigin } from "./store/provenance-ops.js";
export * as propertyRecords from "./model/property-records.js";
export type { DatabaseCore, MigrationReport, PropertyDiff, SchemaIssue } from "./model/property-records.js";
export { StampClock, ZERO_STAMP, compareStamps, parseStamp, stampToString, type Stamp } from "./hlc.js";
export { FIRST_KEY, isValidKey, keyBetween, keysBetween } from "./sortkeys.js";
export { plainText } from "./richtext.js";
export { personOf, presenceName } from "./person.js";
export { MemoryPersistence, StoreReadOnlyError, Tx, WorkspaceStore, keyOf, parseKey, recordKey, WORKSPACE_ID, SKELETON_TYPES, isSkeletonBlock } from "./store/store.js";
export type { LazyPersistence } from "./store/store.js";
export { heldMeetings, liveScan, meetingBlocks, prepareScans, rowCount, type LiveScan } from "./store/live.js";
export { sidebarTree, type SidebarTree } from "./store/live-outline.js";
export type { ChangeOrigin, Persistence, RecordKeyString, RemoteMergeResult, StoreChange, StoreOptions, UndoOutcome, WriteFailure } from "./store/store.js";
export { Formula, FormulaError, FUNCTION_NAMES, referencedProperties } from "./query/formula.js";
export type { FormulaEnvironment, FormulaExpr } from "./query/formula.js";
export * as values from "./query/value.js";
export type { DateValue, FormulaRun, Value } from "./query/value.js";
export { QueryEngine, TITLE_PROPERTY_ID, filterOps, cellText, databaseOfRow, durationText, liveRelationTargets, rowsOf, titleOf, titleProperty } from "./query/engine.js";
export { isTrashed } from "./store/trashed.js";
export type { QueryEngineOptions, QueryResult, RowGroup } from "./query/engine.js";
export { conversionLoss, formatDateValue, plainString, propertyConversion } from "./store/conversion.js";
export type { ConversionPlan } from "./store/conversion.js";
export { APPROX_RECENCY, EXTENDED_SCORES, SearchCorpus, SearchIndex, attachSearchIndex, blockExtraText, contentText, fold, nearWord, typoBudget, typoDistance, rowExtraText, handleSearchMessage, observeSearchDeltas, prepareSearchIndex, rowText, searchDeltaFrom, searchSnapshot, searchTitle, snippet, titleInitials } from "./search/search.js";
export { countSearchFail, SEARCH_FAIL_GAP_MS, type SearchFails } from "./search/search-fails.js";
export type { SearchDelta, SearchFilters, SearchHit, SearchIndexPreparation, SearchOptions, SearchRequest, SearchResponse, SearchSort, SearchSource } from "./search/search.js";
export { importedCalloutIcon, convertCalloutIcon } from "./interop/notion-callout.js";
export { HTMLNode, decodeEntities, parseHTML, pageIDFromLink, sanitizeURL, urlScheme } from "./interop/html.js";
export { LINK_PREVIEW_MAX_BYTES, parseLinkPreview, type BookmarkMeta } from "./interop/link-preview.js";
export { ClipboardHTMLImporter, importedJSON, notionColor } from "./interop/clipboard.js";
export type { ImportedBlock } from "./interop/clipboard.js";
export { HTMLExporter, escapeAttribute, escapeText } from "./interop/export.js";
export type { HTMLExporterOptions } from "./interop/export.js";
export { agreeRelations, relationLimitViolations, relationsBetween, setRelation, singleRelations } from "./store/relations.js";
export { PRIVATE, topmost, createPage, createTeamspace, deleteForever, deleteTeamspace, duplicatePages, renameTeamspace, setTeamspaceIcon, dropPages, emptyTrash, hasPageTitle, insertPage, isDescendant, isPageLike, movePages, renamePage, restorePages, sameSection, sectionOf, setFavorite, sortKeys, subtree, trashPages, trashedPages } from "./store/pages.js";
export { renameWorkspace, setWorkspaceIcon } from "./store/pages.js";
export { breakCycles, cyclicBlocks, nestedPages, orphanCandidates, orphanedBlocks, RECOVERED_BLOCKS_PAGE_ID, rescueOrphans } from "./store/orphans.js";
export { linkUnlinkedMention, unlinkedMentions, unlinkedMentionSteps, type UnlinkedMention } from "./store/unlinked.js";
export type { CreatePageOptions, DropZone, InsertPosition, PageDestination, SectionID } from "./store/pages.js";
// Library, Seitengraph (Shell-Parität)
export * from "./model/domains.js";
export { matchable, rowMatch, buildRowMatcher, type RowMatch } from "./query/row-match.js";
export { previewRowMatch, setRowMatch, clearRowMatch, type MatchDraft, type MatchPreview } from "./store/row-match-ops.js";
export { LIBRARY_COLORS, LIBRARY_PRESETS, libraryTypeFor, setLibraryType, parseLibraryType, type LibraryType } from "./store/library-type.js";
export { LIBRARY_KINDS, duplicateTitleKeys, filterLibrary, libraryItems, titleKey } from "./store/library.js";
export type { LibraryItem, LibraryKind, LibraryQuery, LibrarySort } from "./store/library.js";
export { GRAPH_EDGE_KINDS, buildPageGraph, pageGraphSteps, filterGraph, graphAdjacency } from "./graph/page-graph.js";
export type { GraphEdge, GraphEdgeKind, GraphFilter, GraphNode, GraphNodeKind, PageGraph } from "./graph/page-graph.js";
export { ForceLayout, hashID, layoutBounds, nodeAtPoint } from "./graph/layout.js";
export type { LayoutOptions, Point } from "./graph/layout.js";
export { treeLayout } from "./graph/tree-layout.js";
export type { TreeLayout, TreeLayoutOptions } from "./graph/tree-layout.js";
export { PRIVATE_SECTION, SHARED_SECTION, buildOutline, buildOutlineByWalk, iconText, pageAncestors, pageLocation, pageTitles, sectionKey, structureSignature } from "./store/outline.js";
export { outlineNode } from "./store/outline-keys.js";
export type { Outline, OutlineNode, OutlineSection, TrashEntry } from "./store/outline.js";
// BSD-156: Import und Export (Notion-HTML, Markdown/CSV, Workspace-Archiv, ZIP)
export { ImportIDs, changedSinceImport, contentFingerprint, derivedID, importFingerprint, IMPORT_FINGERPRINT_KEY, notionIDInFileName, notionIDInName, notionUUID, versionHash } from "./interop/importids.js";
export { ImportFiles, basename, bytesSource, dirname, extname, joinPath, normalizePath, stripExtension, subSource } from "./interop/files.js";
export type { ByteSource, LazyFile } from "./interop/files.js";
export {
  commitImportPayload, DRAIN_WINDOW_BYTES, DRAIN_WINDOW_FILES, drainDeferred, prepareFiles, StreamingAssetSink,
  type ImportFile, type ImportPayload, type ImportSummary, type PreparedArchive, type PrepareOptions, type StreamedAsset,
} from "./interop/prepare-files.js";
// BSD-665: Import-Nutzlast als übertragbare Bytes (kein Klonen im Hauptthread)
export { isPackedImportPayload, packImportPayload, packValue, unpackImportPayload, unpackValue, type PackedImportPayload, type PackedImportRecords } from "./interop/payload-codec.js";
export { DEFAULT_ZIP_LIMITS, ImportCancelled, ZIP_EAGER_BYTES, ZipError, crc32, extractZip, isExportArchive, isZip, readZipEntries, sanitizedZipPath, writeZip, zipEntryData, zipEntryStart } from "./interop/zip.js";
export type { ExtractOptions, ExtractResult, ZipEntry, ZipErrorKind, ZipLimits, ZipWriteEntry } from "./interop/zip.js";
export { extractTar, isTar } from "./interop/tar.js";
export { convertForeignExport } from "./interop/foreign/index.js";
export type { ForeignExport } from "./interop/foreign/index.js";
export { DEFAULT_MAX_ASSET_BYTES, formatBytes } from "./interop/asset-size.js";
export { AssetRejected, ImportBuilder, LimitedAssetSink, MemoryAssetSink, importAssetFrom, looksLikeLocalFile, cleanBlock, commitImport, emptyReport, makeBlock, makeRecordID, mimeFor } from "./interop/builder.js";
export type { AssetRef, AssetSink, ImportBuilderOptions, LazyAsset, ImportBuilderWire, ImportReport, NewBlock } from "./interop/builder.js";
// BSD-260 Teil 12: Vorschau von Text-, Code- und CSV-Dateien in Seiten.
export { decodeTextBytes, parseDelimited, previewFile, previewKind, previewLanguage, sniffDelimiter } from "./interop/file-preview.js";
export type { FilePreview, PreviewKind, PreviewLimits, TextEncoding } from "./interop/file-preview.js";
export { classRules, cleanTitle, columnRatio, importedEmoji, NotionHTMLImporter, parseNotionNumber, rowType, svgType, trimRuns, unwrapRedirect } from "./interop/notion-html.js";
export type { NotionHTMLOptions } from "./interop/notion-html.js";
export { codeSpan, decodeCSV, decodeInlineMarkdown, escapeTagLike, linkTarget, encodeCSV, guardCSVFormula, unguardCSVFormula, encodeInlineMarkdown, escapeMarkdown, formatDateValue as formatDateMention, MarkdownImporter, tableCells } from "./interop/markdown.js";
export type { MarkdownBlock, MarkdownImporterOptions } from "./interop/markdown.js";
export { commitPreparedImport, importNotionItems, inferCSVType, leadingEmoji, linkPropertyLines, parseCSVValue, parseRelationCell, uniqueIDPrefix, preparedImportFromWire, preparedImportToWire, prepareImport } from "./interop/notion-import.js";
export type { ImportSource, NotionImportOptions, PreparedImport, PreparedImportWire } from "./interop/notion-import.js";
export { findObsidianVault, ObsidianImporter, parseWikiTarget, splitFrontmatter, yamlList, type ObsidianImportOptions } from "./interop/obsidian-import.js";
export { isLogseqGraph, logseqBlockIDs, logseqTitle, logseqToMarkdown } from "./interop/logseq.js";
export { bundleTitle, highlightToMark, isBearExport, isBundleText, isNoteFile } from "./interop/bear.js";
export { EnexImporter, enexDate, enmlToHTML, parseEnex, type EnexNote, type EnexResource } from "./interop/enex-import.js";
export { md5Hex } from "./interop/md5.js";
export { exportOPML, importOPML, parseOPML, type OutlineNode as OPMLOutline } from "./interop/opml.js";
export { DocxImporter, parseXML, type XNode } from "./interop/docx-import.js";
export { exportDocx, imageSize, type DocxExportOptions } from "./interop/docx-export.js";
export { parseJSONFile, planJSONImport, type JSONImportPlan } from "./interop/json-import.js";
export { exportPageJSON } from "./interop/json-export.js";
export { blocksToMarkdown, encodeURLPath, escapeBlockStart, MarkdownExporter, markdownFileName, visiblePropertyIDs as exportVisiblePropertyIDs } from "./interop/markdown-export.js";
export type { MarkdownExporterOptions, PageLink } from "./interop/markdown-export.js";
export { toRichText, runsOf, replaceInRichText } from "./interop/runs.js";
export { EXPORT_CSS, PRINT_CSS, exportHTMLPage } from "./interop/html-document.js";
export type { HTMLDocumentOptions } from "./interop/html-document.js";
export { base64Encode, embeddableImageType, exportAssetRefs, exportPageHTML, exportWorkspaceHTML, printPageHTML } from "./interop/html-export.js";
export type { HTMLExportOptions, HTMLExportResult } from "./interop/html-export.js";
export { ASSETS_FOLDER, defaultHTMLPageLink, encodeExportPath, exportSummary, planWorkspaceExport, relativeExportPath, subpages, topLevelPages, uniqueExportName, writeExportZip } from "./interop/workspace-export.js";
export type { ExportFormat, ExportPlan, ExportPlanOptions, ExportReport } from "./interop/workspace-export.js";
export { ARCHIVE_FORMAT, ARCHIVE_PLAIN_VERSION, ARCHIVE_VERSION, ArchiveError, PACKAGE_EXTENSION, PACKAGE_RECORDS, applyImported, applyImportedRecords, archiveAssetRefs, archiveEntryPath,
  archiveAssetRefSteps, archiveDamage, archiveHeaderLine, archivePackageSteps, archiveRecordLine, assetRefForEntry, compareArchiveRecords, encodeArchive, importArchive, importArchiveRecords, isArchive, loadArchive, mergeWorkspace, readArchive, writeArchive, writeArchivePackage } from "./interop/archive.js";
export type { ArchiveHeader, ArchiveImportResult, ArchiveReadResult, LoadedArchive } from "./interop/archive.js";
export * from "./backup/backup.js";
export { runAtOnce, sortSteps, Steps, type StepOptions, type Work } from "./backup/steps.js";
// BSD-456: Sicherung vor jedem App-Update.
export * from "./backup/pre-update.js";
// BSD-455: feste Namen/Ports pro Desktop-Kanal (Based Next / Based Beta).
export * from "./desktop-channel.js";
// BSD-155: Datenbank-Operationen, Diagramme, Anzeige-Helfer und gefilterte Beobachtung für @based/database-ui.
export * as dbops from "./store/database-ops.js";
export {
  addDashboardWidget, addOption, addProperty, addRow, addTemplate, addView, changePropertyType, createDatabase, createLinkedView, createTaskTracker, dependencyProperty, ensureWorkspaceTasks, ensureWorkspaceRuns, ensureRunTaskProperty, isRunsDatabase, RUNS_TRACKER_KIND, RUN_ROW_PROPERTIES, RUN_ROW_SOURCES, RUN_ROW_STATUSES, runRowSourceOption, runRowStatusOption, WORKSPACE_RUNS_BLOCK_ID, WORKSPACE_RUNS_DATABASE_ID, type RunRowSource, subtasksProperty, TASK_BLOCKED_BY, TASK_PARENT, TASK_SUBTASKS, isTaskTracker, TASK_PRIORITIES, TASK_STATUSES, TASK_TRACKER_KIND, WORKSPACE_TASKS_BLOCK_ID, WORKSPACE_TASKS_DATABASE_ID, WORKSPACE_TASKS_LIST_ID, taskListGroup,
  dashboardInsert, dashboardMove, dashboardRemove, dashboardSetWidth, dashboardWidgetIDs, defaultViewName, deleteOption, deleteProperty,
  deleteRows, deleteView, duplicateProperty, duplicateRow, duplicateView, evenWidths, filledCellCount, filterRemovingOption,
  filterRemovingProperty, forgetOption, forgetProperty, formulaPropertyReferences, linkMirrors, makeRelationTwoWay, makeWidgetView,
  movePropertyInView, placeProperty, moveDashboardWidget, moveRow, moveRowToCell, moveRowToGroup, groupSettable, setSwimlanes, moveView, propertyNamed, propertyOf, pv, removeDashboardWidget,
  renameProperty, renameView, renamingFormulaReferences, renamingRelatedReferences, setAllPropertiesVisible, setCalculation,
  setColumnWidth, setColumnWidths, setDashboardRowHeight, setDashboardWidgetWidth, setDatabaseLocked, setDatabaseTitle, setFilter, setGroupBy,
  setGroupHidden, setPropertyVisible, setRelationLimitOne, setRelationTarget, setRollup, setRowTitle, setSorts, setValue, setValues, setViewType,
  uniquePropertyName, updateChart, updateOption, updateProperty, setPropertyAutofill, updateView, valueCase, valueForGroup, viewsForBlock, visiblePropertyIDs,
  wouldCreateRollupCycle, DASHBOARD_COLUMNS, DASHBOARD_MAX_WIDGETS_PER_ROW, WIDGET_TYPES,
  databasesNeedingIDCheck, repairUniqueIDs, uniqueIDRepair, valuesMatchingSchema, deleteTemplate, setDefaultTemplate, templatesOf,
  completionOf, isCompleted, setCompleted, sortByHand, type Completion,
  nextRepeatDay, repeatProperty, setTaskRepeat, taskRepeat, TASK_REPEAT, TASK_REPEATS, type TaskRepeat,
} from "./store/database-ops.js";
export { PARENT_ITEM, setSubItems, SUB_ITEMS, subItemsOf, type SubItemsPair } from "./store/sub-items.js";
export { uniteSubItems } from "./store/sub-items-unite.js";
export type { AddRowOptions, CreatedDatabase, CreatedTaskTracker, InsertPosition as RowInsertPosition } from "./store/database-ops.js";
export { discardedRow, discardRow, emptyInside, pointedAt, withoutRow } from "./store/discard.js";
export { lacksRowContents, loadRowContents, setRowContentsLoader, showsRowContents, withRowContents } from "./store/row-contents.js";
export { addStarterTemplate, STARTER_TEMPLATES, type StarterTemplate, type StarterTemplateID } from "./store/starter-templates.js";
export { applySnapshot, captureTemplate, deletePageTemplate, describeTemplate, PAGE_TEMPLATE_TYPE, parseSnapshot, previewSnapshot, putTemplate, savedAssets, savedSnapshot, savedTemplates, savePageTemplate, shareableSnapshot, TEMPLATE_DESCRIPTION_MAX, TEMPLATE_NAME_MAX, templateEntryCount, templateFileRecord, templatesInFile, withAssets, type PreviewDatabase, type TemplateLine, type SavedTemplate, type TemplateDestination, type TemplatePreview, type TemplateSnapshot } from "./store/page-templates.js";
export { GALLERY_TEMPLATES, gallerySnapshot, TEMPLATE_CATEGORIES, type GalleryTemplate, type GalleryTemplateID, type TemplateCategory, type TemplateShape } from "./store/template-gallery.js";
export { chartDateBucket, chartNumber, chartPoints } from "./query/chart.js";
export type { ChartPoint } from "./query/chart.js";
export {
  ADDABLE_PROPERTY_TYPES, CALCULATION_LABELS, FILTER_OP_LABELS, NUMBER_FORMAT_LABELS, NUMBER_FORMATS, PROPERTY_TYPE_LABELS,
  READ_ONLY_TYPES, RELATIVE_DATE_LABELS, calculationOptions, calculationText, formatDateCell, formatDateShort, formatNumber, formatValue, percentShown,
} from "./query/display.js";
export { plainDecimal } from "./query/value.js";
export { changeAffects, databaseDependencies, watchDatabase } from "./query/dependencies.js";
export { DEFAULT_GEOCODER, geocodeURL, lookupAddress, parseGeocode, tileURL, validateTiles, visibleTiles } from "./query/geocode.js";
export type { GeocodeHit, GeocoderConfig, TileConfig } from "./query/geocode.js";
// BSD-8: Kalender und Timeline – Datumslogik (Tagesraster, Zeiträume, Spuren, Zeitachse) und Schreib-Operationen.
export {
  CALENDAR_PROPERTY_TYPES, SpanIndex, TIMELINE_SCALES, addMonths, calendarDateProperty, calendarEndProperty, dateOfDay, dayFromYMD, dayOf,
  dayStart, daysInMonth, formatDay, layoutLanes, monthGrid, nextUnit, resizeSpan, rowSpan, rowSpans, shiftSpan, spanLabel, startOfMonth,
  startOfQuarter, startOfWeek, startOfYear, timelineRange, timelineTicks, today, unitStart, usEnglishInEurope, weekStartForLocale, weekdayOf, ymdOf,
} from "./query/calendar.js";
export type { LaneLayout, LanePlacement, RowSpan, TimelineScale, TimelineTick } from "./query/calendar.js";
export { addRowOnDay, canWriteSpan, databaseIDOfRow, moveRowSpan, resizeRowSpan, setRowSpan, storedDate, storedSpanDays } from "./store/calendar-ops.js";
export type { SpanProperties } from "./store/calendar-ops.js";
// BSD-73: Versionsverlauf pro Seite (git-artig, dedupliziert; Format wie Swift VersionHistory.swift)
export { MemoryHistoryStorage, VersionHistory, compressObject, decompressObject, encodeVersionBlock, versionHash as historyHash, wordCount as versionWordCount } from "./history/version-history.js";
export type { HistoryStats, HistoryStorage, HistoryVersion, VersionContent, VersionHistoryOptions } from "./history/version-history.js";
export { restoreVersion, versionBlocks } from "./history/restore.js";
export type { RestoreOptions, RestoreResult } from "./history/restore.js";
// Editor-Parität: Einfügen (Markdown-Erkennung), Datums-Erwähnungen, Gliederung, Backlinks, Synced Blocks.
export { hasInlineMarkdown, isMarkdownBlockLine, looksLikeMarkdown, pasteKind } from "./editor/paste.js";
export type { PasteInput, PasteKind } from "./editor/paste.js";
export { dateMentionValue, dateParts, dateSuggestions, parseTypedDate, withDateParts } from "./editor/date-mention.js";
export type { DateMentionValue, DateParts, DateSuggestion } from "./editor/date-mention.js";
export { activeHeadingIndex, headingOutline, withDepth } from "./editor/headings.js";
export type { HeadingSource, OutlineHeading } from "./editor/headings.js";
export { countWords, findInText, foldWithMap, pageTextStats, textStats } from "./editor/text-stats.js";
export type { TextMatch, TextStats } from "./editor/text-stats.js";
export { EMOJI_CATALOG, RANDOM_ICONS, randomIcon, searchEmoji } from "./editor/emoji.js";
export { wikilinkBefore } from "./editor/wikilink.js";
export type { EmojiEntry } from "./editor/emoji.js";
export { ICON_COLORS, iconAsText, parsePhosphorIcon, phosphorIcon } from "./editor/icon-ref.js";
export type { IconColor, PhosphorIconRef } from "./editor/icon-ref.js";
export { COVER_COLOR_IDS, COVER_GRADIENT_COUNT, COVER_HEIGHT_MAX, COVER_HEIGHT_MIN, coverHeight, setCoverHeight } from "./store/page-options.js";
export { pageCover, pageFormat, setCoverPosition, setPageCover, setPageFormat, setPageIcon, setPageIconImage } from "./store/page-options.js";
export type { CoverAsset, PageCoverValue, PageFont, PageFormatPatch } from "./store/page-options.js";
export { CODE_LANGUAGES, CODE_VIEWS, codeLanguageID, codePreviewKind, codeView, syntaxTokens, type CodeView } from "./editor/syntax.js";
export type { SyntaxKind, SyntaxToken } from "./editor/syntax.js";
export { embedTarget } from "./editor/embed.js";
export type { EmbedTarget } from "./editor/embed.js";
export { LINK_HINTS, LinkIndex, backlinksTo, heldBacklinks, heldLinks, containingPage, linkedPages, mentionedPages } from "./store/links.js";
export { syncedCopies, syncedDependencies, syncedInstances, syncedOriginal, syncedPasteProblem, trashedRoot, unsyncCopy } from "./store/synced.js";
export type { SyncedPasteProblem } from "./store/synced.js";
// BSD-226: Meeting-Notizen (Datenmodell, Transkript-Chunks, Zeitstempel, Zitate, Zusammenfassung)
export {
  ME_SPEAKER, OTHERS_SPEAKER, TRANSCRIPT_CHUNK_SIZE, assignSpeakers, citations, secondsFromTimecode, segmentOrder, segmentsFromWords, speakerName,
  isRecordingCutNote, micLostNote, recordingCutNote, speakerOf, splitCitations, timecode, transcriptParagraphs, transcriptText, vocabularyFromContext,
} from "./model/meeting.js";
export type {
  AudioTrackRole, Citation, MeetingContextItem, MeetingInfo, MeetingSectionKind, MeetingSpeaker, MeetingStatus, MeetingTrack, SpeakerTurn,
  TranscriptParagraph, TranscriptSegment, TranscriptWord,
} from "./model/meeting.js";
export {
  addMeetingContext, addMeetingTrack, appendTranscript, applyMeetingSummary, applySpeakerTurns, createMeeting, editTranscript, findMeetingSection, insertMeetingAfter,
  meetingContaining, meetingContextText, meetingInfo, pageHasMeeting, meetingNotesText, meetingSection, meetingSummaryTexts, meetingTitleFor, meetingTranscript, voiceNoteTitleFor, captureVoiceTitleFor, isGeneratedVoiceTitle, VOICE_NOTES_PAGE_ID, VOICE_NOTES_TITLE, voiceNotesHome, voiceNotePlace, renameVoiceNote, captureTextParts, CAPTURE_TITLE_CHARS,
  meetingVocabulary, mergeSpeakers, mergedSpeakers, removeMeetingContext, renameSpeaker, replaceTranscript, setMeetingStatus, setMeetingTitle, nameImportedMeeting, titleFromFileName,
  dropRepeatedTranscript, setSegmentSpeaker, stampNote, stampedNotes, transcriptChunks, unstampedNotes, updateMeeting,
} from "./store/meeting-ops.js";
export type { CreateMeetingOptions } from "./store/meeting-ops.js";
export { pageHoldsOnly } from "./store/meeting-title.js";
// BSD-217: Import über die Notion-API.
export { NotionWorkspaceImport, NotionClient, NotionAPIError, fetchTransport, notionTarget, parseNotionTargets, NotionCrawler, mapNotionSnapshot,
  convertNotionFormula, readableNotionFormula, emptySnapshot, notionFileKey, defaultNotionImportOptions } from "./interop/notion-api/index.js";
export type { NotionTransport, NotionResponse, NotionImportOptions as NotionAPIImportOptions, NotionSnapshot, NotionRoot, NotionAPIErrorKind } from "./interop/notion-api/index.js";
export * from "./interop/notion-comments.js";
export type { ConfirmNotionPreview, NotionPreview } from "./interop/notion-preview.js";
export { resolveImportPlaces, type ImportPlace, type ImportPlaces, type ImportReportLine, type ResolvedPlace } from "./interop/import-places.js";
// BSD-230: Datei-Verweise auf den synchronisierten Speicher umschreiben.
export { ASSET_URL_SCHEME, assetIDsInStore, migrateAssetURLBlocks, remapAssetRefs, remapStoreAssets } from "./interop/asset-ids.js";
export * from "./interop/notion-hybrid/index.js";
// Abgleich eines alten Notion-Imports mit einem neuen (liest nur, führt nichts aus).
export { IMPORT_MARK_KEYS, withImportMarksOf, withoutImportMarks } from "./interop/import-marks.js";
export { planReimport } from "./interop/reimport-plan/index.js";
export type { ChangeItem, PlanAction, PlanEntry, PlanInput, PlanMatch, PlanWarning, PlanWorkspace, ReimportPlan } from "./interop/reimport-plan/index.js";
export { graphemes, firstGrapheme, graphemeCount, cutText } from "./graphemes.js";
export { BUTTON_ACTION_KINDS, buttonActionName, buttonLabel, contentBlocks, describeButtonAction, effectiveButtonActions, isKnownButtonAction, runButton, setButton, withoutStep } from "./store/button-ops.js";
export type { ButtonAction, ButtonActionKind, ButtonEffect, ButtonPause, OpenMode, RunButtonOptions } from "./store/button-ops.js";
export {
  beginSession, buildReport, DiagnosticsLog, endSession, formatEntry, heartbeat, LOG_LIMIT, previousSessionNotice, redact, redactSecrets, SESSION_KEY, startStallDetector,
  type DiagnosticsEntry, type DiagnosticsLevel, type DiagnosticsStorage, type ReportFacts, type SessionRecord, type StallDetectorOptions,
} from "./diagnostics.js";
export {
  appendToSession, BREADCRUMB_LIMIT, BreadcrumbTrail, deadMarkers, formatHangMs, FREEZE_MS, HANG_CRUMBS, HANG_LIMIT, HANG_MARKER_GRACE_MS, HANG_MARKER_VERSION, HANG_STORE_KEY,
  HANG_STORE_PER_SESSION, HANG_STORE_SESSIONS, HANG_STORE_VERSION, HANG_THRESHOLDS, hangLine, HangMonitor, hangName, hangReport, hangReportLines, hangStats,
  hangStatsLine, HangWatchdog, loafCulprit, markerHang, noteBreadcrumb, ongoingHangNotice, parseHangMarker, parseHangRecord, parseHangStore, setBreadcrumbSink, storeSession,
  type FrameInfo, type HangInput, type HangMarker, type HangMonitorOptions, type HangRecord, type HangReport, type HangSessionData, type HangSource,
  type HangStats, type HangStoreData, type LoAFScript, type WatchdogEvent, type WatchdogMessage, type WatchdogOptions,
} from "./hangs.js";
export {
  buildCrashReport, CRASH_CONSENT_KEY, CRASH_HANDLED_KEY, CRASH_LOG_LIMIT, CRASH_REPORT_FORMAT, CRASH_REPORT_VERSION, crashKind, crashReportSummary, crashReportText,
  shouldOfferCrashReport, type CrashKind, type CrashReport,
} from "./crashReport.js";
export {
  WB_KINDS, backZ, bounds, danglingConnectors, frontZ, parseWBObject, sortByZ, wbFields,
  type ConnectorEnd, type ConnectorShape, type ConnectorSide, type WBConnector, type WBKind, type WBObject, type WBShape, type WBStyleValue,
} from "./whiteboard/model.js";
export { decodeInk, encodeInk, INK_SCALE, INK_VERSION, InkFormatError, type InkPoint } from "./whiteboard/ink.js";
export { boardFileView, fileExtension, PREVIEW_BYTES, PREVIEW_LINES, textPreview, type BoardFileView, type PreviewLine, type TextPreview } from "./whiteboard/files.js";
export { BOARD_FILL_COLORS, BOARD_HIGHLIGHT_COLORS, BOARD_HIGHLIGHT_WIDTHS, BOARD_PEN_WIDTHS, BOARD_STROKE_COLORS, BOARD_WIDTH_NAMES, type BoardFillColor, type BoardHighlightColor, type BoardStrokeColor } from "./whiteboard/style.js";
export { PATH_POINTS_MAX, PathError, pathToStrokes, type PathPoint } from "./whiteboard/path.js";
export { boardFileParts, FILE_CARD_SIZE, IMAGE_MAX_SIDE, IMAGE_UNKNOWN_SIZE, PDF_PAGE_WIDTH, PREVIEW_SIZES, sniffImageSize, sniffMime, sniffPdfPages, type BoardFileInfo, type BoardFilePart } from "./whiteboard/placefile.js";
export { continueList, hasMarkdown, markdownPlain, parseInline, parseMarkdown, toggleTask, type MdBlock, type MdRun } from "./whiteboard/markdown.js";
export { fileRefOf, heldWorkspaceFiles, workspaceFiles, type WorkspaceFile } from "./whiteboard/workspace-files.js";
export { BOARD_SCRIPT_HELP, BOARD_SCRIPT_MAX, boardHandles, boardOutline, inkPointsOfObject, OUTLINE_INK_MAX, planBoardScript, type BoardPlan, type BoardScriptOptions } from "./whiteboard/agent.js";
// BSD-265 (Whiteboard 3): Tinte – ausdünnen, Treffer, Lasso
export { distanceToInk, inkBounds, inkObjectGeometry, inkPointsOf, pointInPolygon, recognizeShape, shareInside, simplifyInk } from "./whiteboard/stroke.js";
// BSD-264 (Whiteboard 2): Kamera, Geometrie, Raumindex und Board-Objekte als Records
export {
  centerOn, clampZoom, DEFAULT_CAMERA, fitCamera, GRID_STEP, gridStepFor, MAX_ZOOM, MIN_ZOOM, panBy, rectContains, rectFromPoints, rectsIntersect, screenToWorld,
  unionRect, visibleRect, worldRectToScreen, worldToScreen, ZOOM_STEPS, zoomByWheel, zoomLabel, zoomStep, zoomTo,
  type Camera, type Point as BoardPoint, type Rect as BoardRect, type Size as BoardSize,
} from "./whiteboard/viewport.js";
export {
  BoardIndex, connectorPoints, duplicateObjects, facingSide, focusOrder, FRAME_EDGE, FRAME_TITLE_HEIGHT, frontZs, HANDLES, handlePoint, hitHandle, hitsObject, hitTest, indexByID, isConnector, isShape,
  MIN_OBJECT_SIZE, nudgeDelta, objectBounds, objectsInRect, readingOrder, resizeRect, scaleInto, selectionBounds, type Handle,
} from "./whiteboard/geometry.js";
export { boardSelectionText, insertPageFromBoard, outerConnectors, stepBoardPage, withInnerConnectors, type BoardPageStep, type BoardSelectionPage } from "./whiteboard/to-page.js";
export {
  BOARD_BACKGROUNDS, boardBackground, setBoardBackground, type BoardBackground,
  BOARD_FORMAT, BOARD_OBJECT_TYPE, boardObjectFromBlock, boardObjectProps, boardObjectsOf, boardObjectToBlock, createBoardPage, insertBoardPage, isBoardObjectBlock,
  isBoardPage, sameBoardObject, BOARD_PAGE_CARD, boardPageCardID, boardPagesWithoutCard, insertBoardPageCards,
  boardEmbedView, setBoardEmbedView, type BoardEmbedView,
} from "./whiteboard/records.js";
export {
  BUNDLE_FORMAT, BUNDLE_VERSION, CHECKPOINT_EVERY, FEEDBACK_EMAIL, InputRecorder, RECORDER_LIMIT, RECORDER_WINDOW_MS, STRUCTURAL_KEYS,
  reportEmail, systemLabel, type ReportEmail, type ReportEmailInput,
  REPORT_ID, REPORT_MAX_BYTES, REPORT_URL, canSendReport, reportRequestBody, reportSendResult, type ReportSendResult,
  buildBugBundle, bundleID, comboFor, exportEvent, layoutIssues, mapStrings, normalizeDoc, parseBugBundle, replayPlan, scrambleDeep, scrambleHTML, scrambleText, summarizeBundle,
  type BugApp, type BugBundle, type BugBundleInput, type BugBundleSummary, type BugEnv, type BugState, type InputRecorderOptions, type LayoutIssue, type LayoutItem,
  type BlockChangeRecord, type Lazy, type Mods, type RecordedEvent, type RecordedInput, type Rect, type ReplayAction, type ReplayPlan, type SelectionInfo,
} from "./bugReport.js";
export {
  applyBlockChanges, blockAtPath, blockDoc, blockDocOf, blockPath, isBlockDoc, loadBlockDoc, mapReplaySelection, observePageChanges, pageBlocks,
  resolveReplaySelection,
  type BlockDoc, type BlockNode, type ReplayIDs,
} from "./editor/recording.js";
// BSD-382 (ADR 0016, E1): Befehle des neuen Block-Editors (Namensraum, damit nichts mit Seiten-/Store-Funktionen kollidiert).
export { BLOCK_COLOR_NAMES, BLOCK_SCRIPT_HELP, BLOCK_SCRIPT_MAX, blockHandles, blockOutline, markdownWithDateMentions, putMarkdownBlocks, runBlockScript, shortHandles, withDateMentions, type BlockOutlineOptions, type BlockScriptOptions, type BlockScriptResult } from "./editor/agent.js";
export * as blockCommands from "./editor/commands/index.js";
export type { BasedClipboard, BlockPlace, DropZone as BlockDropZone, Focus as EditorFocus, TextRange as EditorTextRange } from "./editor/commands/index.js";
export { createFuzzyIndex, normalizeSearch, type FuzzyFields, type FuzzyIndex } from "./fuzzy.js";

export { dateText } from "./model/dateText.js";
export { sameJSON } from "./same-json.js";
export { calendarDayStart, localDay, normalizeDate, resolveDate, stampDay, withCalendarDays } from "./model/calendar-day.js";
// Drive (11.12.2026): Dateien und Ordner als Records auf dem Dateispeicher des Syncs.
export { DRIVE_DEPTH_MAX, DRIVE_FILE_TYPE, DRIVE_FOLDER_TYPE, DRIVE_NAME_MAX, DRIVE_RECORD_TYPES, DriveStore, driveDescendants, driveIndex, driveName, driveParent, drivePath, driveTrashed, splitExtension } from "./drive/drive.js";
export type { DriveFile, DriveFileData, DriveFolder, DriveFolderData, DriveIndex, DriveItem, DriveSnapshot } from "./drive/drive.js";
// Plan „Based benutzbar machen“, Etappe 1 (12.12.2026): eine Adresse für jedes Ding.
export { OBJECT_TYPES, objectLink, pageIDOfLink, parseObjectLink } from "./model/objectLink.js";
export type { KnownObjectType, ObjectLinkRef } from "./model/objectLink.js";
export { editMentions, insertMention, mentionParts, mentionPlain, mentionRefs, mentionRuns, mentionSource, mentionValue, readMentions, runLink, startsMention } from "./model/mentionText.js";
export type { MentionPart } from "./model/mentionText.js";
// Notion-Import ohne Token: HTML-Export und eine Beschreibung der Datenbanken.
export { OFFLINE_FINDING, notionExportDatabases, offlineNotionSource, type OfflineNotionSource, type OfflineStats } from "./interop/notion-offline/source.js";
export { FINDING as DESCRIPTION_FINDING, OfflineFindings, inspectNotionDescription, parseNotionDescription, type NotionDescription } from "./interop/notion-offline/description.js";
// Formulare: Fragen, Prüfung, Absenden (App und öffentliche Seite des Servers) und Orte.
export * from "./store/forms.js";
export { coordinateError, encodePlace, hasCoordinates, parseCoordinate, parsePlace, type Place } from "./model/place.js";
export { parseNumberInput } from "./model/numberInput.js";
