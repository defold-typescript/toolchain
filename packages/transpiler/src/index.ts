export { isBunTestSource } from "./bun-test-source";
export type { BundledLibrary, BundledModule } from "./bundled-libraries";
export {
  BUNDLED_LIBRARIES,
  bundledModuleOfRequire,
  bundledModules,
  ECS_LIBRARY,
  HSM_LIBRARY,
  librarySourceFiles,
  requireLibrarySourceDir,
  resolveLibrarySourceDir,
} from "./bundled-libraries";
export type {
  ClosureSite,
  ClosureViolation,
  ClosureViolationKind,
  CompanionClosure,
} from "./companion-closure";
export { COMPANION_INTERNAL_FIELD, computeCompanionClosure } from "./companion-closure";
export type { ComponentAnimationIndex } from "./component-animation-index";
export {
  buildComponentAnimationIndex,
  componentIdOfSameObjectAddress,
} from "./component-animation-index";
export { buildConfigKeyIndex, readGameProjectSetting } from "./config-key-index";
export type { ManagedBootstrap } from "./debug-bootstrap";
export {
  DEBUG_BLOCK_BEGIN,
  DEBUG_BLOCK_END,
  DEBUG_MANAGED_BLOCK,
  findManagedBootstrap,
} from "./debug-bootstrap";
export { findEmittedRequires, LUALIB_REQUIRE_NAME, requiresLualib } from "./emitted-requires";
export { GO_PROPERTY_DIRECT_CALL_MESSAGE } from "./go-property-direct-call";
export type { GuiFlipbookIndex } from "./gui-flipbook-index";
export { buildGuiFlipbookIndex } from "./gui-flipbook-index";
export type { GuiNodeIndex } from "./gui-node-index";
export {
  buildGuiNodeIndex,
  guiScriptResourceOf,
  guiScriptResourcesOf,
} from "./gui-node-index";
export { buildInputActionIndex } from "./input-action-index";
export { isMissingJsGlobalDiagnostic } from "./js-runtime-globals";
export type {
  ExtensionDependency,
  LibraryIncludedEntries,
  LibrarySceneDocument,
  LibrarySceneDocuments,
  LibrarySharedEntry,
} from "./library-dependencies";
export {
  archiveGameProjectEntry,
  archiveWrapperOf,
  isContainedResourcePath,
  LIBRARY_DEPENDENCY_ROOT,
  libraryIncludeDirFiles,
  libraryIncludedEntries,
  readGameProjectDependencies,
  readLibraryIncludeDirs,
  readLibrarySceneDocuments,
  rewriteGameProjectDependency,
} from "./library-dependencies";
export {
  type GlobalShadowsMode,
  LUA_GLOBAL_SHADOW_CODE,
  luaGlobalShadowMessage,
  luaLocalShadowMessage,
  readGlobalShadowsSetting,
} from "./lua-global-shadows";
export { scanEmittedRequires } from "./lua-require-scan";
export { findMainEntryFactoryImports } from "./main-entry-factory-imports";
export type { BuildConfig, ScriptKind, SourceOutputKind } from "./output-paths";
export {
  computeOutputRel,
  DEFAULT_INCLUDE,
  parseBuildConfig,
  projectRelativeBase,
  requirePathForRel,
  SCRIPT_SUFFIX_BY_KIND,
  stripIncludeBase,
} from "./output-paths";
export { getProgramDiagnostics } from "./program-diagnostics";
export type { TranspileDiagnostic, TranspileProjectResult } from "./project-output";
export { compileLibraryModules, compileLibrarySourceMaps } from "./project-output";
export {
  isDefignoredPath,
  parseDefignore,
  SCAFFOLDED_DEFIGNORE_LINES,
} from "./project-resources";
export type { PropertyEvaluationResult, PropertyValue } from "./property-default-evaluator";
export { evaluatePropertyDefaults, loadPropertyEvaluator } from "./property-default-evaluator";
export { rewriteEmittedRequires } from "./require-rewrite";
export {
  type Box2dBuildBackend,
  buildSceneAddressDeclaration,
} from "./scene-address-declaration";
export type { SceneCollectionRoles, SceneCollectionRolesInput } from "./scene-collection-roles";
export { buildSceneCollectionRoles } from "./scene-collection-roles";
export type { ComponentDeclarations, SceneComponentIndex } from "./scene-component-index";
export {
  buildSceneComponentIndex,
  collectComponentDeclarations,
  collectComponentIds,
} from "./scene-component-index";
export type { SceneReadHost } from "./scene-documents";
export {
  ANIMATION_ASSET_EXTENSIONS,
  COLLECTION_REFERENCE_EXTENSIONS,
  displayPathOf,
  GAME_PROJECT_DOCUMENT,
  GUI_EXTENSIONS,
  INPUT_BINDING_EXTENSIONS,
  isExcludedProjectPath,
  LIBRARY_SCENE_EXTENSIONS,
  listProjectResourcePaths,
  PROJECT_EXTENSIONS,
  readSceneDocuments,
  SCENE_EXTENSIONS,
} from "./scene-documents";
export type { NamingContext } from "./scene-naming-context";
export {
  buildScriptNamingContexts,
  relativeAddressesFrom,
  socketOfAddress,
} from "./scene-naming-context";
export type { SceneObjectPathIndex } from "./scene-object-path-index";
export { buildSceneObjectPathIndex } from "./scene-object-path-index";
export type { SceneMessage } from "./scene-text-format";
export { parseSceneTextFormat, SceneTextFormatError } from "./scene-text-format";
export type { TranspileSession, TranspileSessionOptions } from "./session";
export { createTranspileSession } from "./session";
export type { TextScriptPropertyFinding } from "./text-script-property";
export { findTextScriptProperties } from "./text-script-property";
export { TIMERS_REQUIRE_NAME } from "./timers-runtime";
export type { TranspileProjectInput, TranspileResult } from "./transpile";
export { transpile, transpileProject } from "./transpile";
export type { EffectiveTsconfig } from "./tsconfig-effective";
export { readEffectiveTsconfig } from "./tsconfig-effective";
export type { ClassifiedSlot } from "./url-address-slots";
export {
  addressClassOfArgument,
  addressEntryOfArgument,
  isAddressClass,
  isFragmentCaret,
  resolveClassifiedSlotAtPosition,
} from "./url-address-slots";
export type { CrossWorldAddressFinding } from "./url-cross-world-address";
export { checkCrossWorldAddresses, slotRejectsForeignSocket } from "./url-cross-world-address";
export type {
  SceneObjectComponents,
  UrlFragmentFinding,
  UrlFragmentReport,
} from "./url-fragment-reachability";
export { checkUrlFragmentReachability } from "./url-fragment-reachability";
export type { MissingFragmentFinding } from "./url-missing-fragment";
export { checkMissingComponentFragments } from "./url-missing-fragment";
