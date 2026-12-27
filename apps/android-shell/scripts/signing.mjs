// 调试签名钥匙：出包固定用打包机长期目录里的同一把钥匙，签名前用 keytool 核对证书指纹，出包后再用 apksigner 核对一次。
// 钥匙、口令都不进仓库、不打日志；证书指纹是公开信息，可以打印。用法和迁移见 ../README.md 的“签名钥匙”一节。
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** 安卓调试钥匙的通用约定（AGP 自动生成的 debug.keystore 也是这一套），不是秘密；要换就用环境变量，别写进仓库。 */
export const DEBUG_KEY_ALIAS = "androiddebugkey";
export const DEBUG_KEYSTORE_PASSWORD = "android";

/** 默认钥匙位置：~/.local/share/friends-eye/android/debug.keystore。 */
export function defaultKeystorePath(home = homedir()) {
  return join(home, ".local", "share", "friends-eye", "android", "debug.keystore");
}

/** 期望指纹文件：和钥匙放在一起，叫 <钥匙文件名>.cert-sha256。 */
export const expectedFingerprintFile = (keystore) => `${keystore}.cert-sha256`;

export class SigningError extends Error {}

/** 把 "AB:CD:…"、"abcd…"、带空白的写法统一成 64 位小写十六进制；不是 SHA-256 时返回 null。 */
export function normalizeFingerprint(text) {
  const hex = String(text ?? "")
    .replace(/[\s:]/g, "")
    .toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}

/** 写给人看的格式：AB:CD:…。 */
export const formatFingerprint = (hex) => hex.toUpperCase().match(/../g).join(":");

const generateCommand = (keystore) =>
  [
    `mkdir -p "${dirname(keystore)}"`,
    `keytool -genkeypair -v -keystore "${keystore}" -storetype PKCS12 -alias ${DEBUG_KEY_ALIAS} -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" -storepass ${DEBUG_KEYSTORE_PASSWORD} -keypass ${DEBUG_KEYSTORE_PASSWORD}`,
  ].join("\n  ");

/**
 * 从环境变量读签名设置。
 * FEY_ANDROID_KEYSTORE：钥匙路径，默认 ~/.local/share/friends-eye/android/debug.keystore
 * FEY_ANDROID_KEY_ALIAS / FEY_ANDROID_KEYSTORE_PASSWORD / FEY_ANDROID_KEY_PASSWORD：默认是调试钥匙的通用约定
 * FEY_ANDROID_CERT_SHA256：期望的证书 SHA-256；不设时读 <钥匙>.cert-sha256
 * 相对路径按执行命令的目录算（pnpm 记在 INIT_CWD 里；脚本本身在 apps/android-shell 下运行）。
 */
export function resolveSigning(env = process.env, { home = homedir(), cwd = env.INIT_CWD || process.cwd() } = {}) {
  const configured = env.FEY_ANDROID_KEYSTORE;
  const keystore = configured
    ? isAbsolute(configured)
      ? configured
      : resolve(cwd, configured)
    : defaultKeystorePath(home);
  const where = configured ? `FEY_ANDROID_KEYSTORE 指定的 ${keystore}` : `默认位置 ${keystore}`;
  if (!existsSync(keystore)) {
    throw new SigningError(
      [
        `${where} 没有调试签名钥匙，停止出包（不会自动生成新钥匙，否则签名会和已发出的包不同）。`,
        "怎么放：",
        "  - 已有固定钥匙：从原打包机拷到这个位置（或用 FEY_ANDROID_KEYSTORE 指向它），权限设成 600；",
        "  - 第一次建钥匙（之后装过旧包的手机要卸载一次）：",
        `  ${generateCommand(keystore)}`,
        "详见 apps/android-shell/README.md 的“签名钥匙”一节。",
      ].join("\n"),
    );
  }
  if (!statSync(keystore).isFile()) throw new SigningError(`${where} 不是文件`);

  const storePassword = env.FEY_ANDROID_KEYSTORE_PASSWORD || DEBUG_KEYSTORE_PASSWORD;
  const signing = {
    keystore,
    keyAlias: env.FEY_ANDROID_KEY_ALIAS || DEBUG_KEY_ALIAS,
    storePassword,
    keyPassword: env.FEY_ANDROID_KEY_PASSWORD || storePassword,
  };

  if (env.FEY_ANDROID_CERT_SHA256) {
    const expected = normalizeFingerprint(env.FEY_ANDROID_CERT_SHA256);
    if (!expected) throw new SigningError("FEY_ANDROID_CERT_SHA256 不是 SHA-256 证书指纹（64 位十六进制，可带冒号）");
    return { ...signing, expected, expectedSource: "环境变量 FEY_ANDROID_CERT_SHA256" };
  }
  const file = expectedFingerprintFile(keystore);
  if (!existsSync(file)) {
    throw new SigningError(
      [
        `没有配置期望的证书指纹，停止出包。二选一：`,
        `  - 把指纹写进 ${file}（一行，64 位十六进制，可带冒号）；`,
        "  - 或设环境变量 FEY_ANDROID_CERT_SHA256。",
        "指纹要和发布配置里登记的测试证书一致；这把钥匙的指纹可以用 README“签名钥匙”一节的 keytool 命令读出来核对。",
      ].join("\n"),
    );
  }
  const expected = normalizeFingerprint(readFileSync(file, "utf8"));
  if (!expected) throw new SigningError(`${file} 里不是 SHA-256 证书指纹（应为一行 64 位十六进制，可带冒号）`);
  return { ...signing, expected, expectedSource: file };
}

/** keytool -list -v 输出里的 SHA256 指纹（英文输出）。 */
export function parseKeytoolSha256(output) {
  const match = /^\s*SHA256:\s*([0-9A-Fa-f:]+)\s*$/m.exec(output ?? "");
  return match ? normalizeFingerprint(match[1]) : null;
}

/** apksigner verify --print-certs 输出里每个签名者的证书 SHA-256。 */
export function parseApksignerSha256(output) {
  return [...(output ?? "").matchAll(/^Signer #\d+ certificate SHA-256 digest:\s*([0-9a-fA-F]+)\s*$/gm)].map((m) =>
    normalizeFingerprint(m[1]),
  );
}

/** 口令走环境变量（-storepass:env），不出现在命令行和日志里。 */
const PASSWORD_ENV = "FEY_ANDROID_KEYSTORE_PASSWORD";

/** 用 keytool 读钥匙里证书的 SHA-256。 */
export function readKeystoreSha256(signing, { keytool = "keytool", env = process.env } = {}) {
  const result = spawnSync(
    keytool,
    [
      "-J-Duser.language=en",
      "-list",
      "-v",
      "-keystore",
      signing.keystore,
      "-alias",
      signing.keyAlias,
      "-storepass:env",
      PASSWORD_ENV,
    ],
    { encoding: "utf8", env: { ...env, [PASSWORD_ENV]: signing.storePassword } },
  );
  if (result.error) throw new SigningError(`keytool 没能运行：${result.error.message}`);
  if (result.status !== 0) {
    const reason = `${result.stdout ?? ""}${result.stderr ?? ""}`.split("\n").find((line) => /error/i.test(line));
    throw new SigningError(
      `keytool 读不出 ${signing.keystore} 里别名 ${signing.keyAlias} 的证书（退出码 ${result.status}${reason ? `：${reason.trim()}` : ""}）。口令或别名不对时，用 FEY_ANDROID_KEYSTORE_PASSWORD、FEY_ANDROID_KEY_ALIAS 指定`,
    );
  }
  const sha256 = parseKeytoolSha256(result.stdout);
  if (!sha256) throw new SigningError("keytool 的输出里没有 SHA256 证书指纹");
  return sha256;
}

/** 实际指纹和期望指纹必须一致，不一致时写明两个指纹。 */
export function assertFingerprint(actual, expected, { what, expectedSource }) {
  if (actual !== expected) {
    throw new SigningError(
      [
        `${what}的证书指纹和期望值不一致，停止出包：`,
        `  实际：${formatFingerprint(actual)}`,
        `  期望：${formatFingerprint(expected)}（来自 ${expectedSource}）`,
        "确认用的是哪把钥匙：钥匙拿错了就换回固定钥匙；确实换了钥匙，就同时改期望指纹和发布配置里的测试证书。",
      ].join("\n"),
    );
  }
}

/** 出包前：找到钥匙、读出指纹并核对，返回签名设置和给 Gradle 的环境变量。 */
export function prepareSigning(env = process.env, { home, cwd, keytool } = {}) {
  const signing = resolveSigning(env, { home, cwd });
  const sha256 = readKeystoreSha256(signing, { keytool, env });
  assertFingerprint(sha256, signing.expected, {
    what: `钥匙 ${signing.keystore} `,
    expectedSource: signing.expectedSource,
  });
  return {
    ...signing,
    sha256,
    // android/app/build.gradle 的 signingConfigs.debug 读这几个变量。
    gradleEnv: {
      FEY_ANDROID_KEYSTORE: signing.keystore,
      FEY_ANDROID_KEY_ALIAS: signing.keyAlias,
      FEY_ANDROID_KEYSTORE_PASSWORD: signing.storePassword,
      FEY_ANDROID_KEY_PASSWORD: signing.keyPassword,
    },
  };
}

/** 出包后：安装包只能有一个签名者，证书就是期望的那张。 */
export function verifyApkSignature(apk, signing, { apksigner, env = process.env }) {
  const result = spawnSync(apksigner, ["verify", "--print-certs", apk], { encoding: "utf8", env });
  if (result.error) throw new SigningError(`apksigner 没能运行：${result.error.message}`);
  if (result.status !== 0)
    throw new SigningError(`apksigner 校验签名失败（退出码 ${result.status}）：${result.stderr}`);
  const signers = parseApksignerSha256(result.stdout);
  if (signers.length !== 1 || !signers[0]) {
    throw new SigningError(`安装包应有一个签名者，apksigner 读到 ${signers.length} 个`);
  }
  assertFingerprint(signers[0], signing.expected, { what: "安装包", expectedSource: signing.expectedSource });
  return signers[0];
}
