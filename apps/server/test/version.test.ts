import { readFileSync } from "node:fs";
import { APP_VERSION } from "@friends-eye/shared";
import { describe, expect, it } from "vitest";

const root = new URL("../../../", import.meta.url);

describe("版本号", () => {
  it("前后端、安卓壳、共用包和根目录的 package.json 都和 APP_VERSION 一致", () => {
    expect(APP_VERSION).toBe("0.4.1");
    for (const path of [
      "package.json",
      "apps/server/package.json",
      "apps/mobile/package.json",
      "apps/android-shell/package.json",
      "packages/shared/package.json",
    ]) {
      const pkg = JSON.parse(readFileSync(new URL(path, root), "utf8")) as { version?: string };
      expect(pkg.version, path).toBe(APP_VERSION);
    }
  });
});
