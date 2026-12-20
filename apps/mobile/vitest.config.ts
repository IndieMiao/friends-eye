import { defineProject, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.js";

export default mergeConfig(
  viteConfig,
  defineProject({
    test: {
      name: "mobile",
      environment: "jsdom",
      include: ["test/**/*.test.{ts,tsx}"],
    },
  }),
);
