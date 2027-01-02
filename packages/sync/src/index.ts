// @based/sync – lokaler Speicher (SQLite, gleiches Format wie die Swift-App) und Sync-v2-Client
// (docs/sync-protocol.md). Treiber: `@based/sync/node` (node:sqlite) und `@based/sync/wasm` (Browser-Worker, OPFS).
import { CORE_VERSION } from "@based/core";

export const SYNC_PROTOCOL_VERSION = 2;
export const coreVersion = CORE_VERSION;

export * from "./sql.js";
export { recoverWrites } from "./writes.js";
export type { WriteRecovery } from "./writes.js";
export { CURRENT_SCHEMA_VERSION, MIGRATIONS, openBlockedMessage, PROPERTY_RECORDS_SCHEMA_VERSION, PersistenceError, enablePropertyRecords, hasPropertyRecords, migrate, schemaVersion } from "./migrations.js";
export type { Migration } from "./migrations.js";
export { LAZY_INDEXES, LOCAL_DERIVED, PARENT_SQL, SKELETON_SQL, SqlitePersistence, decodeStamp, deviceNodeID, encodeStamp, openWorkspace, resolveNode, revertPropertyRecords } from "./persistence.js";
export type { ChangeEntry, DeviceNodeStore, LiveText, NodeResolution, UndecodableRow } from "./persistence.js";
export { SYNCED_BUT_INCOMPLETE, syncedButWaiting, approveServerChange, pendingServerChange, PULL_SKIPPED_KEY, NOT_FROM_SERVER, SERVER_CHANGE_PAUSED, SYNC_WAITING, SYNC_RECEIVING, SERVER_CONSENT_KEY, SyncServerChangeError, FULL_PULL_OWED_KEY, PULLED_KEY, PUSHED_KEY, PUSH_ALL_KEY, PUSH_DEFERRED_KEY, SERVER_KEY, SERVER_RUNS_KEY, SyncStoppedError, PULL_PAGE_BYTES, PULL_PAGE_MAX, gzipText, syncCapabilities, SyncClient, SyncHTTPError, SyncProtocolError, MAX_SYNC_PROTOCOL, UPDATE_TO_SYNC, CLOCK_SKEW_LIMIT_MS, clockSkewFrom, decodeDeletions, decodeRecordList, decodeRecords } from "./client.js";
export type { ServerChange, DecodedRecords, ServerInfo, SyncCapabilities, SyncClientOptions, SyncLog, SyncRoundResult, WireDeletion } from "./client.js";
// BSD-73: Versionsverlauf in einer eigenen Datei (history.sqlite, Format wie Swift)
export { HISTORY_SCHEMA, SqliteHistoryStorage } from "./history.js";
// BSD-78: Dateien als inhaltsadressierte Blobs über den Server-Sync
export { ASSET_HASH, ASSET_QUEUE_KEY, AssetError, AssetSync, DEFAULT_ASSET_CHUNK, MemoryAssetBlobStore, isAssetHash, safeBlobType, sha256Hex } from "./assets.js";
export type { AssetBlobStore, AssetErrorCode, AssetMetaStore, AssetServer, AssetSyncOptions, AssetSyncStatus, QueuedUpload, StoredAsset } from "./assets.js";
export { GONE_KEY } from "./gone-on-server.js";
export type { GoneItem } from "./gone-on-server.js";
export { limitedFetch, REQUEST_LIMIT_MS, RequestTimeoutError } from "./deadline.js";
// Teilen über den Server (docs/sharing.md)
export { LINK_ROLES, SHARE_ROLE_LABEL, ShareAPI, ShareAPIError, publishedLink, shareErrorMessage, shareURL } from "./share.js";
export type { CommentAnchor, NewPageOrder, PageComment, PageAccess, PageOrder, PageOrders, PageOrderStatus, ShareLinkInfo, ShareLinkKind, SharePerson, ShareRole } from "./share.js";
// BSD-220: Y-Zustände der Editor-Dokumente in einer eigenen Datei (ydocs.sqlite, nie gesynct)
export { MemoryYDocStorage, SqliteYDocStorage, YDOCS_SCHEMA } from "./ydocs.js";
export type { YDocStorage } from "./ydocs.js";
export { FOLDER_FORMAT_VERSION, isNewerSegment, FolderAssets, FolderSync, parseSegment, segmentName, snapshotName } from "./folder.js";
export type { FolderChangeLog, FolderRoundResult, FolderSyncOptions, FolderSyncState, FolderTarget } from "./folder.js";
