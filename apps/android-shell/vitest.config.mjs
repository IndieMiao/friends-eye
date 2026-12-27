import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "android-shell",
    environment: "node",
    include: ["test/**/*.test.mjs"],
  },
});
