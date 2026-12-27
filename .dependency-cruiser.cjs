/** 依赖方向检查：手机端和后端互不引用，共用包不依赖任何 app，不许循环依赖或引用未声明的包。 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "mobile-not-to-server",
      severity: "error",
      from: { path: "^apps/mobile/" },
      to: { path: "^apps/server/" },
    },
    {
      name: "server-not-to-mobile",
      severity: "error",
      from: { path: "^apps/server/" },
      to: { path: "^apps/mobile/" },
    },
    {
      name: "packages-not-to-apps",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "e2e-not-to-source",
      comment: "e2e 只通过浏览器访问，不直接引用应用源码",
      severity: "error",
      from: { path: "^e2e/" },
      to: { path: "^(apps|packages)/" },
    },
    {
      name: "not-to-unresolvable",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "no-non-package-json",
      comment: "引用的包必须写进所在包或根目录的 package.json",
      severity: "error",
      from: {},
      to: { dependencyTypes: ["npm-no-pkg", "npm-unknown"] },
    },
    {
      name: "not-to-dev-dep-from-src",
      comment: "运行时代码不能依赖 devDependencies",
      severity: "error",
      from: { path: "^(apps|packages)/[^/]+/src/", pathNot: "\\.test\\.tsx?$" },
      to: { dependencyTypes: ["npm-dev"], dependencyTypesNot: ["type-only"] },
    },
  ],
  options: {
    doNotFollow: { path: ["node_modules"] },
    exclude: {
      path: "^((apps|packages)/[^/]+|e2e)/(dist|dist-native|\\.tsbuild)/|^apps/android-shell/(android|release)/",
    },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["source", "import", "require", "node", "default", "types"],
      extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
      mainFields: ["module", "main", "types", "typings"],
    },
  },
};
