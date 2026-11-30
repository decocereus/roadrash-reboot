import { configDefaults, defineConfig } from "vitest/config";

const viteTests = [
  "apps/**/*.test.tsx",
  "packages/**/*.test.tsx",
  "apps/web/test/actor-tables.test.ts",
  "apps/web/test/asset-load.test.ts",
  "apps/web/test/bar-stool.test.ts",
  "apps/web/test/bazaar-kit.test.ts",
  "apps/web/test/bike-posture.test.ts",
  "apps/web/test/bike-shadow-pass.test.ts",
  "apps/web/test/celebrity-load.test.ts",
  "apps/web/test/model-slots.test.ts",
  "apps/web/test/planted-hands.test.ts",
  "apps/web/test/renderer-lifecycle-build.test.ts",
  "apps/web/test/renderer-lifecycle-glow.test.ts",
  "apps/web/test/renderer-lifecycle.test.ts",
  "apps/web/test/rider-clearance.test.ts",
  "apps/web/test/rider-gait.test.ts",
  "apps/web/test/seated-callers.test.ts",
  "apps/web/test/shadow-casters.test.ts",
  "apps/web/test/walker-model.test.ts",
];
const policeTest = "packages/career/src/police.test.ts";
const nativeImports = { nodeLoader: false, viteModuleRunner: false };

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          exclude: [...configDefaults.exclude, ...viteTests, policeTest],
          experimental: nativeImports,
          include: [
            "apps/**/*.test.ts",
            "packages/**/*.test.ts",
            "scripts/**/*.test.ts",
            "tools/{art,perf,verify,road-test,rooms}/test/**/*.test.ts",
          ],
          name: "node",
          setupFiles: ["tools/perf/test/bench-queue-env.ts"],
        },
      },
      {
        test: {
          experimental: nativeImports,
          include: [policeTest],
          name: "police",
        },
      },
      {
        test: {
          globalSetup: ["apps/web/test/pull-art.ts"],
          include: viteTests,
          name: "vite",
          setupFiles: ["apps/web/test/node-images.ts"],
        },
      },
    ],
  },
});
