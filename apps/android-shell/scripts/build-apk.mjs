// 打安卓调试安装包（FEY-C-82 实验）：pnpm --filter @friends-eye/android-shell apk
// 依次：用 FEY_NATIVE_SHELL=1 构建手机端网页（不带 Service Worker）→ cap sync 拷进安卓工程 → gradle assembleDebug，
// 产出在 apps/android-shell/release/：
//   friends-eye-<版本>-android-debug.apk          调试签名的安装包
//   friends-eye-<版本>-android-debug.apk.sha256   sha256sum 格式
// 需要 JDK 21+（JAVA_HOME）和 Android SDK（ANDROID_HOME，默认 /opt/android-sdk，要有 platforms;android-36 和 build-tools;36.1.0）。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const shell = fileURLToPath(new URL("..", import.meta.url));
const android = join(shell, "android");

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

const javaHome = process.env.JAVA_HOME;
if (!javaHome) fail("没有设置 JAVA_HOME（要 JDK 21 或更新）");
const javaVersion = spawnSync(join(javaHome, "bin", "java"), ["-version"], { encoding: "utf8" });
const major = Number(/version "(\d+)/.exec(javaVersion.stderr ?? "")?.[1]);
if (!(major >= 21)) fail(`JAVA_HOME 的 Java 版本是 ${major || "未知"}，Capacitor 9 要 21 或更新`);

const androidHome = process.env.ANDROID_HOME ?? "/opt/android-sdk";
if (!existsSync(join(androidHome, "platforms", "android-36"))) fail(`${androidHome} 里没有 platforms;android-36`);
const env = { ...process.env, ANDROID_HOME: androidHome, FEY_NATIVE_SHELL: "1" };

run("pnpm", ["--filter", "@friends-eye/mobile", "build"], { env });
run("pnpm", ["exec", "cap", "sync", "android"], { env });
run("./gradlew", ["--no-daemon", "assembleDebug"], { cwd: android, env });

const { version } = JSON.parse(readFileSync(join(shell, "package.json"), "utf8"));
const name = `friends-eye-${version}-android-debug.apk`;
const out = join(shell, "release");
mkdirSync(out, { recursive: true });
copyFileSync(join(android, "app", "build", "outputs", "apk", "debug", "app-debug.apk"), join(out, name));
const sha256 = createHash("sha256")
  .update(readFileSync(join(out, name)))
  .digest("hex");
writeFileSync(join(out, `${name}.sha256`), `${sha256}  ${name}\n`);
console.log(`apk：${join(out, name)}\nsha256：${sha256}`);
