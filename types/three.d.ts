// Ambient module shims so `import("three")` and its addon subpaths type-check
// under strict mode. ModelViewer3D consumes these via dynamic import and treats
// the results as `any`, so full upstream types are not required here.
declare module "three";
declare module "three/examples/jsm/loaders/GLTFLoader.js";
declare module "three/examples/jsm/controls/OrbitControls.js";
