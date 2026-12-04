// 平台出口：桌面（Tauri）契约 + 错误码辅助。
// 产品层从这里 import；旧 PlatformAdapter 双实现（harmony/browser）已随 v8
// 架构删除，`DesktopProjectHost` 是作品库的唯一契约。
export {
    audioFaultOf,
    isClosedContextError,
    readAudioContextState,
    resumeAudioContext,
    type AudioContextState,
    type AudioFault
} from './audio-context.ts';
export {isCancelledError, parsePlatformErrorCode, platformError} from './errors.ts';
export type {PlatformError, PlatformErrorCode} from './errors.ts';
export {
    desktopProjects,
    exportBytes,
    exportBytesWithSaveDialog,
    exportTargetLabel,
    openExternal,
    openExternalWithFallback,
    EXPORT_CHUNK_BYTES,
    hostInfo,
    isTauriHost,
    type DesktopFileStamp,
    type DesktopGitAvailability,
    type DesktopGitBranch,
    type DesktopGitCommandResult,
    type DesktopGitConflictPath,
    type DesktopGitConflictStages,
    type DesktopGitDiffStat,
    type DesktopGitInfo,
    type DesktopGitLogEntry,
    type DesktopGitMarkState,
    type DesktopGitMergeOutput,
    type DesktopGitMergeResolveOutput,
    type DesktopGitProjectDiff,
    type DesktopGitStatus,
    type DesktopGitStatusEntry,
    type DesktopMergeChoice,
    type DesktopProjectBundle,
    type DesktopProjectFileStat,
    type DesktopProjectHost,
    type DesktopProjectLocation,
    type DesktopProjectMeta,
    type DesktopProjectSummary,
    type ExportDelivery,
    type HostInfo,
    type LinkDevice,
    type RegisterExistingResult
} from './desktop.ts';
export {
    classifyMediaError,
    ensurePermission,
    type MediaFailure,
    type PermissionOutcome,
    type PermissionScope
} from './permissions.ts';
export {
    createPreferenceLayer,
    getPreference,
    hydratePreferences,
    preferenceSnapshot,
    removePreference,
    setPreference,
    type PreferenceHostBridge,
    type PreferenceLayer,
    type PreferenceLayerOptions,
    type PreferenceMap,
    type PreferenceStorage
} from './prefs.ts';
