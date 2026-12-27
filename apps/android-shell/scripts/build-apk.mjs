// 打安卓调试安装包：pnpm android:apk（等于 pnpm --filter @friends-eye/android-shell apk）
// 依次：用 FEY_NATIVE_SHELL=1 构建手机端网页（不带 Service Worker）→ cap sync 拷进安卓工程 → gradle assembleDebug，
// 产出在 apps/android-shell/release/：
//   friends-eye-<版本>-android-debug.apk          调试签名的安装包（固定用打包机长期目录里的钥匙，见 signing.mjs）
//   friends-eye-<版本>-android-debug.apk.sha256   sha256sum 格式
// 需要 JDK 21+（JAVA_HOME，没设时用 PATH 里的 java）和 Android SDK（ANDROID_HOME 或 ANDROID_SDK_ROOT），
// SDK 要装的 platforms / build-tools 版本见 android/gradle.properties。步骤和可调的环境变量见 README.md。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatFingerprint, prepareSigning, SigningError, verifyApkSignature } from "./signing.mjs";

const shell = fileURLToPath(new URL("..", import.meta.url));
const root = join(shell, "..", "..");
const android = join(shell, "android");
const appId = "cn.gensen.friendseye.dev";

function fail(message) {
  console.error(`apk：${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd: shell, stdio: "inherit", ...options });
  if (result.error) fail(`${command} 没能运行：${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.join(" ")} 退出码 ${result.status}`);
}

/** 读 key=value 格式的 properties 文件（只认简单的一行一项）。 */
function readProperties(path) {
  const entries = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^\s*([^#!\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) entries[match[1]] = match[2].replaceAll("\\:", ":");
  }
  return entries;
}

/** Gradle 项目属性：环境变量 ORG_GRADLE_PROJECT_<名字> 优先，其次 gradle.properties。 */
const gradleProperties = readProperties(join(android, "gradle.properties"));
const gradleProperty = (name) => process.env[`ORG_GRADLE_PROJECT_${name}`] ?? gradleProperties[name];

// 1. 版本号：安装包的 versionName 取根目录 package.json，android-shell 自己的 package.json 也要一致。
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const version = readJson(join(root, "package.json")).version;
if (readJson(join(shell, "package.json")).version !== version)
  fail(`apps/android-shell/package.json 的版本号不是 ${version}`);

// 2. JDK：Capacitor 9 要 21 或更新。
const javaHome = process.env.JAVA_HOME;
const java = javaHome ? join(javaHome, "bin", "java") : "java";
const javaVersion = spawnSync(java, ["-version"], { encoding: "utf8" });
const major = Number(/version "(\d+)/.exec(javaVersion.stderr ?? "")?.[1]);
if (!(major >= 21)) {
  fail(
    `${javaHome ? `JAVA_HOME（${javaHome}）` : "PATH 里"}的 Java 版本是 ${major || "找不到"}，Capacitor 9 要 21 或更新，请把 JAVA_HOME 设成 JDK 21 的目录`,
  );
}

// 3. Android SDK：要有 gradle.properties 里写的 platforms 和 build-tools。
const androidHome = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
if (!androidHome) fail("没有设置 ANDROID_HOME（Android SDK 目录）");
const compileSdk = gradleProperty("feyCompileSdk");
const buildTools = gradleProperty("feyBuildTools");
if (!existsSync(join(androidHome, "platforms", `android-${compileSdk}`))) {
  fail(
    `${androidHome} 里没有 platforms;android-${compileSdk}（装上，或用 ORG_GRADLE_PROJECT_feyCompileSdk 换成已装的版本）`,
  );
}
const aapt2 = join(androidHome, "build-tools", buildTools, "aapt2");
if (!existsSync(aapt2)) {
  fail(`${androidHome} 里没有 build-tools;${buildTools}（装上，或用 ORG_GRADLE_PROJECT_feyBuildTools 换成已装的版本）`);
}
const apksigner = join(androidHome, "build-tools", buildTools, "apksigner");
if (!existsSync(apksigner)) fail(`${androidHome} 的 build-tools;${buildTools} 里没有 apksigner`);

// 4. 签名钥匙：固定用长期目录里的钥匙，先用 keytool 核对证书指纹，对不上或没有钥匙就停。
const javaPath = javaHome ? { PATH: `${join(javaHome, "bin")}${delimiter}${process.env.PATH ?? ""}` } : {};
const keytool = javaHome ? join(javaHome, "bin", "keytool") : "keytool";
let signing;
try {
  signing = prepareSigning(process.env, { keytool });
} catch (error) {
  if (error instanceof SigningError) fail(error.message);
  throw error;
}
console.log(
  `apk：签名钥匙 ${signing.keystore}（别名 ${signing.keyAlias}），证书 SHA-256 ${formatFingerprint(signing.sha256)}，与 ${signing.expectedSource} 一致`,
);
const env = { ...process.env, ...javaPath, ...signing.gradleEnv, ANDROID_HOME: androidHome, FEY_NATIVE_SHELL: "1" };

// 5. 可选：打包机下载 Gradle 很慢时，FEY_GRADLE_DIST_ZIP 指向事先下好的同版本 zip，放进 wrapper 缓存。
//    wrapper 仍按 gradle-wrapper.properties 里的 distributionSha256Sum 校验。
const localDistribution = process.env.FEY_GRADLE_DIST_ZIP;
if (localDistribution) {
  const wrapper = readProperties(join(android, "gradle", "wrapper", "gradle-wrapper.properties"));
  const url = wrapper.distributionUrl;
  const zipName = url.slice(url.lastIndexOf("/") + 1);
  const hash = BigInt(`0x${createHash("md5").update(url).digest("hex")}`).toString(36);
  const gradleHome = process.env.GRADLE_USER_HOME ?? join(process.env.HOME ?? "", ".gradle");
  const target = join(gradleHome, "wrapper", "dists", zipName.replace(/\.zip$/, ""), hash, zipName);
  if (!existsSync(target)) {
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(localDistribution, target);
    console.log(`apk：已把 ${localDistribution} 放进 Gradle wrapper 缓存 ${target}`);
  }
}

// 6. 构建。
const output = join(android, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
rmSync(output, { force: true });
run("pnpm", ["--filter", "@friends-eye/mobile", "build"], { env });
run("pnpm", ["exec", "cap", "sync", "android"], { env });
run(process.platform === "win32" ? "gradlew.bat" : "./gradlew", ["--no-daemon", "assembleDebug"], {
  cwd: android,
  env,
});

// 7. 核对签名、包名和版本，拷到 release/ 并写校验值。
try {
  verifyApkSignature(output, signing, { apksigner, env });
} catch (error) {
  if (error instanceof SigningError) fail(error.message);
  throw error;
}
console.log(`apk：安装包签名证书 SHA-256 ${formatFingerprint(signing.sha256)}`);
const badging = spawnSync(aapt2, ["dump", "badging", output], { encoding: "utf8" });
const packageLine = badging.stdout?.split("\n").find((line) => line.startsWith("package:")) ?? "";
console.log(`apk：${packageLine}`);
const expectedCode = String(version.split(".").reduce((code, part) => code * 100 + Number(part), 0));
const field = (name) => new RegExp(`${name}='([^']*)'`).exec(packageLine)?.[1];
if (field("name") !== appId) fail(`包名是 ${field("name")}，应为 ${appId}`);
if (field("versionName") !== version) fail(`versionName 是 ${field("versionName")}，应为 ${version}`);
if (field("versionCode") !== expectedCode) fail(`versionCode 是 ${field("versionCode")}，应为 ${expectedCode}`);

const name = `friends-eye-${version}-android-debug.apk`;
const out = join(shell, "release");
mkdirSync(out, { recursive: true });
copyFileSync(output, join(out, name));
const sha256 = createHash("sha256")
  .update(readFileSync(join(out, name)))
  .digest("hex");
writeFileSync(join(out, `${name}.sha256`), `${sha256}  ${name}\n`);
console.log(`apk：${join(out, name)}\nsha256：${sha256}`);
