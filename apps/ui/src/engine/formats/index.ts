// 容器编解码出口：.tess 容器 / tesslo.json / .sb3 互通。
export {TESS_FORMAT_VERSION} from './tess-meta.ts';
export type {TessloMeta} from './tess-meta.ts';
export {createTessloMeta, TessFormatError, validateTessloMeta} from './tess-meta.ts';
export type {TessBuildInput, TessContainer} from './tess.ts';
export {readTess, readTessMeta, writeTess} from './tess.ts';
export type {WorkFormat} from './sb3.ts';
export {buildSb3, detectFormat, sb3ToTess} from './sb3.ts';
export {buildSprite3} from './sprite3.ts';
export {fingerprintProject, stableStringify} from './fingerprint.ts';
export {
    parseProjectJson,
    scanConflicts,
    serializeProjectJson,
    type ConflictReport
} from './project-json.ts';
export {
    assetsToDataUriMap,
    buildExportedHtml,
    buildIconLink,
    PLAYER_DATA_ELEMENT_ID,
    PLAYER_PLACEHOLDER_DATA,
    PLAYER_PLACEHOLDER_ICON,
    PLAYER_PLACEHOLDER_TITLE,
    type EmbeddedProjectData
} from './exported-html.ts';
export {sanitizeExportFileName} from './file-name.ts';
