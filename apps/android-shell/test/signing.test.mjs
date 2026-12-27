import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertFingerprint,
  defaultKeystorePath,
  expectedFingerprintFile,
  formatFingerprint,
  normalizeFingerprint,
  parseApksignerSha256,
  parseKeytoolSha256,
  prepareSigning,
  resolveSigning,
  SigningError,
  verifyApkSignature,
} from "../scripts/signing.mjs";

const A = "c41fd3a374ea46d981dc6886cc87ec9536555fd9094791d5190d28a488e73793";
const B = "a1a9ccdec27c6afe652cb9ebc8eda23d064059888d99793214c2f6fd6a2f6169";

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fey-signing-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** 假的 keytool / apksigner：把参数和口令环境变量记到文件，输出固定内容。 */
function fakeTool(name, stdout, status = 0) {
  const path = join(dir, name);
  const log = join(dir, `${name}.args`);
  writeFileSync(
    path,
    `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\nprintf '%s' "$FEY_ANDROID_KEYSTORE_PASSWORD" > '${log}.pass'\ncat <<'EOF'\n${stdout}\nEOF\nexit ${status}\n`,
  );
  chmodSync(path, 0o755);
  return { path, log };
}

const keytoolOutput = (hex) => `Alias name: androiddebugkey
Certificate fingerprints:
\t SHA1: 00:11
\t SHA256: ${formatFingerprint(hex)}
Signature algorithm name: SHA384withRSA`;

function placeKeystore(name = "debug.keystore") {
  const path = join(dir, name);
  writeFileSync(path, "not a real keystore");
  return path;
}

describe("指纹格式", () => {
  it("带冒号、大写、空白的写法都统一成小写十六进制", () => {
    expect(normalizeFingerprint(` ${formatFingerprint(A)}\n`)).toBe(A);
    expect(normalizeFingerprint(A.toUpperCase())).toBe(A);
    expect(normalizeFingerprint("abcd")).toBeNull();
    expect(normalizeFingerprint(`${A}00`)).toBeNull();
  });

  it("从 keytool 和 apksigner 的输出里读出 SHA-256", () => {
    expect(parseKeytoolSha256(keytoolOutput(A))).toBe(A);
    expect(parseKeytoolSha256("SHA1: 00:11")).toBeNull();
    expect(
      parseApksignerSha256(
        `Signer #1 certificate DN: CN=Android Debug\nSigner #1 certificate SHA-256 digest: ${A}\nSigner #1 certificate SHA-1 digest: 0011`,
      ),
    ).toEqual([A]);
  });
});

describe("找钥匙和期望指纹", () => {
  it("默认在 ~/.local/share/friends-eye/android/debug.keystore", () => {
    expect(defaultKeystorePath("/home/u")).toBe("/home/u/.local/share/friends-eye/android/debug.keystore");
  });

  it("钥匙不存在时停下并说明怎么放，不生成新钥匙", () => {
    expect(() => resolveSigning({}, { home: dir })).toThrow(SigningError);
    expect(() => resolveSigning({}, { home: dir })).toThrow(/没有调试签名钥匙.*不会自动生成/s);
    expect(() => resolveSigning({}, { home: dir })).toThrow(/keytool -genkeypair/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("FEY_ANDROID_KEYSTORE 改位置，相对路径按当前目录算", () => {
    placeKeystore("my.keystore");
    writeFileSync(join(dir, "my.keystore.cert-sha256"), formatFingerprint(A));
    const signing = resolveSigning({ FEY_ANDROID_KEYSTORE: "my.keystore" }, { home: "/nowhere", cwd: dir });
    expect(signing).toMatchObject({
      keystore: join(dir, "my.keystore"),
      keyAlias: "androiddebugkey",
      expected: A,
      expectedSource: join(dir, "my.keystore.cert-sha256"),
    });
  });

  it("经 pnpm 运行时，相对路径按 INIT_CWD（执行命令的目录）算", () => {
    placeKeystore("my.keystore");
    writeFileSync(join(dir, "my.keystore.cert-sha256"), A);
    const signing = resolveSigning({ FEY_ANDROID_KEYSTORE: "my.keystore", INIT_CWD: dir }, { home: "/nowhere" });
    expect(signing.keystore).toBe(join(dir, "my.keystore"));
  });

  it("期望指纹：环境变量优先于钥匙旁边的文件；都没有时停下", () => {
    const keystore = placeKeystore();
    expect(() => resolveSigning({ FEY_ANDROID_KEYSTORE: keystore })).toThrow(/没有配置期望的证书指纹/);
    writeFileSync(expectedFingerprintFile(keystore), `${A}\n`);
    expect(resolveSigning({ FEY_ANDROID_KEYSTORE: keystore }).expected).toBe(A);
    const fromEnv = resolveSigning({ FEY_ANDROID_KEYSTORE: keystore, FEY_ANDROID_CERT_SHA256: B });
    expect(fromEnv).toMatchObject({ expected: B, expectedSource: "环境变量 FEY_ANDROID_CERT_SHA256" });
    expect(() => resolveSigning({ FEY_ANDROID_KEYSTORE: keystore, FEY_ANDROID_CERT_SHA256: "abc" })).toThrow(
      /不是 SHA-256/,
    );
    writeFileSync(expectedFingerprintFile(keystore), "garbage");
    expect(() => resolveSigning({ FEY_ANDROID_KEYSTORE: keystore })).toThrow(/不是 SHA-256/);
  });
});

describe("出包前核对", () => {
  it("指纹一致：返回给 Gradle 的环境变量，口令只走环境变量不进命令行", () => {
    const keystore = placeKeystore();
    const keytool = fakeTool("keytool", keytoolOutput(A));
    const signing = prepareSigning(
      { FEY_ANDROID_KEYSTORE: keystore, FEY_ANDROID_CERT_SHA256: A, FEY_ANDROID_KEYSTORE_PASSWORD: "s3cret" },
      { keytool: keytool.path },
    );
    expect(signing.sha256).toBe(A);
    expect(signing.gradleEnv).toEqual({
      FEY_ANDROID_KEYSTORE: keystore,
      FEY_ANDROID_KEY_ALIAS: "androiddebugkey",
      FEY_ANDROID_KEYSTORE_PASSWORD: "s3cret",
      FEY_ANDROID_KEY_PASSWORD: "s3cret",
    });
    const args = readFileSync(keytool.log, "utf8");
    expect(args).toContain("-storepass:env\nFEY_ANDROID_KEYSTORE_PASSWORD");
    expect(args).not.toContain("s3cret");
    expect(readFileSync(`${keytool.log}.pass`, "utf8")).toBe("s3cret");
  });

  it("指纹不一致：停下并写明两个指纹", () => {
    const keystore = placeKeystore();
    const keytool = fakeTool("keytool", keytoolOutput(A));
    expect(() =>
      prepareSigning({ FEY_ANDROID_KEYSTORE: keystore, FEY_ANDROID_CERT_SHA256: B }, { keytool: keytool.path }),
    ).toThrow(new RegExp(`实际：${formatFingerprint(A)}[\\s\\S]*期望：${formatFingerprint(B)}`));
  });

  it("keytool 读不出（口令不对）时停下，报错里不带口令", () => {
    const keystore = placeKeystore();
    const keytool = fakeTool("keytool", "keytool error: java.io.IOException: keystore password was incorrect", 1);
    let message = "";
    try {
      prepareSigning(
        { FEY_ANDROID_KEYSTORE: keystore, FEY_ANDROID_CERT_SHA256: A, FEY_ANDROID_KEYSTORE_PASSWORD: "s3cret" },
        { keytool: keytool.path },
      );
    } catch (error) {
      message = error.message;
    }
    expect(message).toMatch(/keystore password was incorrect/);
    expect(message).not.toContain("s3cret");
  });
});

describe("出包后核对安装包签名", () => {
  const signing = { expected: A, expectedSource: "测试" };

  it("一个签名者且证书一致时通过", () => {
    const apksigner = fakeTool("apksigner", `Signer #1 certificate SHA-256 digest: ${A}`);
    expect(verifyApkSignature("x.apk", signing, { apksigner: apksigner.path })).toBe(A);
  });

  it("证书不一致或签名者不是一个时停下", () => {
    const other = fakeTool("apksigner", `Signer #1 certificate SHA-256 digest: ${B}`);
    expect(() => verifyApkSignature("x.apk", signing, { apksigner: other.path })).toThrow(
      /安装包的证书指纹和期望值不一致/,
    );
    const two = fakeTool(
      "apksigner2",
      `Signer #1 certificate SHA-256 digest: ${A}\nSigner #2 certificate SHA-256 digest: ${B}`,
    );
    expect(() => verifyApkSignature("x.apk", signing, { apksigner: two.path })).toThrow(/应有一个签名者/);
  });

  it("assertFingerprint 只在一致时放行", () => {
    expect(() => assertFingerprint(A, A, { what: "x", expectedSource: "y" })).not.toThrow();
    expect(() => assertFingerprint(A, B, { what: "x", expectedSource: "y" })).toThrow(SigningError);
  });
});

const hasKeytool = spawnSync("keytool", ["-help"], { encoding: "utf8" }).status === 0;

describe.skipIf(!hasKeytool)("真实 keytool", () => {
  it("同一把钥匙连续读两次指纹相同，和 keytool 自己算的一致", () => {
    const keyDir = join(dir, "android");
    mkdirSync(keyDir);
    const keystore = join(keyDir, "debug.keystore");
    const made = spawnSync(
      "keytool",
      [
        "-genkeypair",
        "-keystore",
        keystore,
        "-storetype",
        "PKCS12",
        "-alias",
        "androiddebugkey",
        "-keyalg",
        "RSA",
        "-keysize",
        "2048",
        "-validity",
        "1",
        "-dname",
        "CN=Android Debug,O=Android,C=US",
        "-storepass",
        "android",
        "-keypass",
        "android",
      ],
      { encoding: "utf8" },
    );
    expect(made.status, made.stderr).toBe(0);
    const listed = spawnSync(
      "keytool",
      ["-J-Duser.language=en", "-list", "-v", "-keystore", keystore, "-storepass", "android"],
      { encoding: "utf8" },
    );
    const actual = parseKeytoolSha256(listed.stdout);
    expect(actual).toMatch(/^[0-9a-f]{64}$/);
    writeFileSync(expectedFingerprintFile(keystore), formatFingerprint(actual));
    const first = prepareSigning({ FEY_ANDROID_KEYSTORE: keystore });
    const second = prepareSigning({ FEY_ANDROID_KEYSTORE: keystore });
    expect(first.sha256).toBe(actual);
    expect(second.sha256).toBe(first.sha256);
    expect(() => prepareSigning({ FEY_ANDROID_KEYSTORE: keystore, FEY_ANDROID_CERT_SHA256: B })).toThrow(
      /和期望值不一致/,
    );
  }, 30_000);
});
