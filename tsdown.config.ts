import { readFileSync } from "node:fs";
import { defineConfig } from "tsdown";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

export default defineConfig({
    entry: [
        "src/index.ts",
        "src/catalogs/index.ts",
        "src/smart-account/index.ts",
        "src/server-session.ts",
        "src/account-signer/index.ts",
        "src/shared/errors.ts",
        "src/gen/index.ts",
        "src/gen/**/*_pb.ts",
        "src/wired-services.ts",
        "src/services/*/service.ts",
    ],
    format: "esm",
    target: "es2022",
    platform: "neutral",
    root: "src",
    clean: true,
    define: { __POLYESTER_SDK_VERSION__: JSON.stringify(version) },
    unbundle: true,
    dts: {
        sourcemap: true,
    },
});
