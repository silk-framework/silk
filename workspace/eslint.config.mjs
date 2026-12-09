import { defineConfig, includeIgnoreFile } from "eslint/config";
import { fileURLToPath } from "node:url";
import { workspaceConfig } from "./eslint.shared.mjs";

export default defineConfig(
    includeIgnoreFile(fileURLToPath(new URL(".gitignore", import.meta.url)), { gitignoreResolution: true }),
    workspaceConfig,
);
