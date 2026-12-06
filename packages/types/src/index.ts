export {
  type ApiAvailability,
  type ApiMigrationCatalog,
  type ApiMigrationEntry,
  type ApiSymbolIdentity,
  type AvailabilityLabel,
  type AvailabilityLabelKind,
  type AvailabilityLabelOptions,
  applyMigrationOverlay,
  availabilityLabel,
  type Box2dBackend,
  collectSymbolIdentities,
  deriveAvailabilityMatrix,
  groupByLogicalName,
  isSignatureTransition,
  type LogicalNameGroup,
  normalizedFunctionSignature,
  signatureTransitionNames,
  symbolIdentityKey,
  symbolNameKey,
  type VersionSurface,
  validateAvailability,
} from "./api-availability";
export type {
  ApiFunction,
  ApiModule,
  ApiParameter,
  ApiVariable,
  SkipOverloadRule,
} from "./api-doc";
export { parseDefoldApiDoc, withholdOverloads } from "./api-doc";
export {
  DEFOLD_TYPE_MAP,
  type Hash,
  type Matrix4,
  type Quaternion,
  type Url,
  type Vector,
  type Vector3,
  type Vector4,
} from "./core-types";
export {
  type DocCommentParts,
  type ExampleSegment,
  type ExampleSegmentation,
  examplesHtmlToMarkdown,
  htmlToCodeText,
  htmlToDocText,
  renderDocComment,
  segmentExampleRegions,
  splitExampleSources,
} from "./doc-comment";
export {
  box2dArmPartner,
  box2dArmText,
  type EmitOptions,
  emitDeclarations,
  emitSymbolSignatures,
  firstSlotAlternativeOf,
  isFunctionTypeText,
  routeTypeDeclarations,
  type SlotType,
  type SlotTypes,
  type SymbolSignature,
  TS_IDENTIFIER,
  TS_RESERVED_NAMES,
} from "./emit-dts";
export { ENGINE_TYPE_NAME_OVERRIDES, engineTypeName } from "./engine-type-name";
export {
  hashExampleSource,
  lookupExampleSegments,
  lookupExampleTranslations,
  lookupTranslation,
  proseLuaFences,
  type Translation,
  type TranslationStore,
  translateProseFences,
} from "./example-store";
export {
  type EngineIndexBaseRow,
  engineIndexBaseRows,
  engineIndexBaseTable,
} from "./index-base-table";
export {
  appendNotes,
  INDEX_SLOT_CLASSIFICATIONS,
  type IndexSlotClass,
  type IndexSlotClassification,
  type LibraryIndexSlotClassifications,
  libraryIndexBaseNotes,
  parseLibraryIndexSlotClassifications,
  withIndexBaseNotes,
  withLibraryIndexBaseNotes,
} from "./index-slot-classifications";
export {
  hasTopLevelUnion,
  luaMultiReturn,
  needsArrayParens,
  varargElementType,
} from "./library-signature";
export {
  defineGuiScript,
  defineRenderScript,
  defineScript,
  type GuiScriptHooks,
  type GuiScriptHooksWithProperties,
  type InputAction,
  type InputTouch,
  type RenderScriptHooks,
  type RenderScriptHooksWithProperties,
  SCRIPT_HOOK_NAMES,
  type ScriptHookName,
  type ScriptHooks,
  type ScriptHooksWithProperties,
  type ScriptProperties,
  type ScriptPropertiesOf,
  type ScriptProperty,
} from "./lifecycle";
export {
  LUALS_VARARG_TOKEN,
  type LualsLeafResolver,
  type LualsMapResult,
  type LualsPosition,
  mapLualsCallSignatureExpression,
  mapLualsExpression,
  matchBracket,
  splitTopLevel,
} from "./luals-type-expr";
export {
  type ModuleWrapOptions,
  type WrapOptions,
  wrapAsAmbientGlobal,
  wrapAsGlobalTableModule,
  wrapAsModule,
} from "./publish-dts";
export {
  type RefDoc,
  type RefDocElement,
  type RefDocFunctionElement,
  type RefDocParameter,
  scriptApiToRefDoc,
} from "./script-api";
export {
  applyScriptApiCorrections,
  SCRIPT_API_CORRECTIONS,
  type ScriptApiAddition,
  type ScriptApiCall,
  type ScriptApiCorrection,
  type ScriptApiDrop,
  type ScriptApiReplacement,
  scriptApiSignature,
  scriptApiSurface,
} from "./script-api-corrections";
export {
  lookupSignature,
  type SignatureOverride,
  type SignatureStore,
  signatureArmsFor,
  signatureStoreFor,
} from "./signature-store";
export {
  classifyUrlParameter,
  collectParameterSlots,
  collectUrlParameterSlots,
  parameterTypesSatisfyClass,
  REQUIRED_TYPES,
  type SocketScope,
  slotAcceptsForeignSocket,
  type UrlParameterClass,
  type UrlParameterEntry,
  type UrlParameterSlot,
  type UrlParameterSource,
  type UrlParameterTable,
} from "./url-parameters";
