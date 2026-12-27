// 打部署包：pnpm release
// 构建全部包，然后在 release/ 下产出
//   friends-eye-<版本>-<系统>-<架构>.tar.gz         解开是 friends-eye-<版本>/，内含后端、生产依赖、数据库迁移和手机端静态文件
//   friends-eye-<版本>-<系统>-<架构>.tar.gz.sha256  sha256sum 格式，可用 sha256sum -c 校验
// 后端依赖里有原生模块（better-sqlite3、sharp），包只能在同一系统、同一架构、同一 Node 大版本上运行。
// 部署步骤见 docs/deploy.md（也随包放在 DEPLOY.md）。
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createGzip } from "node:zlib";

const root = fileURLToPath(new URL("..", import.meta.url));
const at = (...parts) => join(root, ...parts);

function fail(message) {
  console.error(`release：${message}`);
  process.exit(1);
}

/** 运行命令，返回失败原因；成功返回 undefined。 */
function tryRun(command, args) {
  console.log(`$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) return `${command} 没能运行：${result.error.message}`;
  if (result.status !== 0) return `${command} ${args.join(" ")} 退出码 ${result.status}`;
  return undefined;
}

function run(command, args) {
  const problem = tryRun(command, args);
  if (problem) fail(problem);
}

function output(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

// 1. 版本号：各 package.json 和共用包里的 APP_VERSION 必须一致。
const readJson = (path) => JSON.parse(readFileSync(at(path), "utf8"));
const version = readJson("package.json").version;
for (const path of [
  "apps/server/package.json",
  "apps/mobile/package.json",
  "apps/android-shell/package.json",
  "packages/shared/package.json",
]) {
  if (readJson(path).version !== version) fail(`${path} 的版本号不是 ${version}`);
}
const shared = readFileSync(at("packages/shared/src/version.ts"), "utf8");
if (!shared.includes(`APP_VERSION = "${version}"`))
  fail(`packages/shared/src/version.ts 的 APP_VERSION 不是 ${version}`);

const nodeMajor = process.versions.node.split(".")[0];
if (nodeMajor !== "24") fail(`要用 Node 24 打包（原生模块按 Node 大版本编译），当前是 ${process.version}`);

const name = `friends-eye-${version}`;
const archiveName = `${name}-${process.platform}-${process.arch}.tar.gz`;
const releaseDir = at("release");
const stage = join(releaseDir, name);
const deployDir = join(releaseDir, ".deploy");
const archive = join(releaseDir, archiveName);
const checksum = `${archive}.sha256`;

// 2. 构建（类型检查 + 后端编译 + 手机端 vite build）。
run("pnpm", ["build"]);

for (const path of [stage, deployDir, archive, checksum]) rmSync(path, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });

// 3. 后端的生产依赖（含共用包）。pnpm deploy --prod 会把工作区的安装状态记成“只装生产依赖”，
//    之后 pnpm exec / pnpm run 会自动按生产模式重装、删掉开发依赖；这里先存一份，结束后原样放回。
const workspaceState = at("node_modules", ".pnpm-workspace-state-v1.json");
const savedState = existsSync(workspaceState) ? readFileSync(workspaceState) : undefined;
const deployProblem = tryRun("pnpm", ["--filter", "@friends-eye/server", "deploy", "--legacy", "--prod", deployDir]);
if (savedState) writeFileSync(workspaceState, savedState);
if (deployProblem) fail(deployProblem);

// 4. 组装：只放运行要用的东西。
mkdirSync(join(stage, "dist"), { recursive: true });
renameSync(join(deployDir, "node_modules"), join(stage, "node_modules"));
rmSync(deployDir, { recursive: true, force: true });
cpSync(at("apps/server/dist/src"), join(stage, "dist", "src"), { recursive: true });
cpSync(at("apps/server/drizzle"), join(stage, "drizzle"), { recursive: true });
cpSync(at("apps/mobile/dist"), join(stage, "public"), { recursive: true });
copyFileSync(at("docs/deploy.md"), join(stage, "DEPLOY.md"));
for (const required of [
  "dist/src/index.js",
  "dist/src/cli/admin-main.js",
  "drizzle/meta/_journal.json",
  "public/index.html",
]) {
  if (!existsSync(join(stage, required))) fail(`包里缺 ${required}`);
}

const commit = output("git", ["rev-parse", "HEAD"]);
const dirty = output("git", ["status", "--porcelain"]) !== "";
writeFileSync(
  join(stage, "package.json"),
  `${JSON.stringify(
    {
      name: "friends-eye",
      version,
      private: true,
      type: "module",
      engines: { node: ">=24 <25" },
      scripts: { start: "node dist/src/index.js", admin: "node dist/src/cli/admin-main.js" },
    },
    null,
    2,
  )}\n`,
);
writeFileSync(
  join(stage, "BUILD.txt"),
  [
    `version: ${version}`,
    `commit: ${commit || "unknown"}${dirty ? " (工作区有未提交的改动)" : ""}`,
    `node: ${process.version}`,
    `platform: ${process.platform}-${process.arch}`,
    `built_at: ${new Date().toISOString()}`,
    "",
  ].join("\n"),
);

// 5. 打包并算 SHA-256。GNU tar 时把属主记成 root、权限统一成 755/644，在别的机器上解开不带打包人的 uid。
const gnuTar = output("tar", ["--version"]).includes("GNU tar");
const tarArgs = gnuTar ? ["--sort=name", "--owner=0", "--group=0", "--numeric-owner", "--mode=u+rwX,go+rX,go-w"] : [];
const tar = spawn("tar", [...tarArgs, "-cf", "-", "-C", releaseDir, name], { stdio: ["ignore", "pipe", "inherit"] });
const tarExit = new Promise((resolve, reject) => {
  tar.on("error", reject);
  tar.on("close", resolve);
});
const hash = createHash("sha256");
await pipeline(
  tar.stdout,
  createGzip({ level: 9 }),
  new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  }),
  createWriteStream(archive),
);
const tarStatus = await tarExit;
if (tarStatus !== 0) fail(`tar 退出码 ${tarStatus}`);
const sha256 = hash.digest("hex");
writeFileSync(checksum, `${sha256}  ${archiveName}\n`);

const megabytes = (statSync(archive).size / 1024 / 1024).toFixed(1);
console.log(`\n部署包：release/${archiveName}（${megabytes} MB）`);
console.log(`SHA-256：${sha256}`);
console.log(`校验文件：release/${archiveName}.sha256`);
console.log(`解开后的目录：release/${name}/（可直接删）`);
