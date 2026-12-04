/**
 * Ensure monorepo workspace CLI executables (`bcas`, `aging-check`, `bcas-mcp`)
 * are linked into `node_modules/.bin/` with executable permissions so `npx bcas`
 * works offline and inside sandboxes without hitting npm's `_npx` cache.
 */

import { chmodSync, existsSync, lstatSync, mkdirSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const WORKSPACE_BINS: readonly {
  readonly name: string;
  readonly sourceRel: string;
  readonly linkTarget: string;
}[] = [
  {
    name: "bcas",
    sourceRel: "packages/cli/src/cli.ts",
    linkTarget: "../@bcas/cli/src/cli.ts",
  },
  {
    name: "aging-check",
    sourceRel: "packages/cli/src/cli.ts",
    linkTarget: "../@bcas/cli/src/cli.ts",
  },
  {
    name: "bcas-mcp",
    sourceRel: "packages/mcp/src/server.ts",
    linkTarget: "../@bcas/mcp/src/server.ts",
  },
];

export function linkMonorepoBins(repoRoot: string = REPO_ROOT): void {
  if (!existsSync(join(repoRoot, "node_modules"))) {
    return;
  }
  const binDir = join(repoRoot, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  for (const entry of WORKSPACE_BINS) {
    const absTarget = resolve(repoRoot, entry.sourceRel);
    if (!existsSync(absTarget)) continue;
    try {
      chmodSync(absTarget, 0o755);
    } catch {
      // Ignore chmod errors on platforms/filesystems that disallow it.
    }
    const linkPath = join(binDir, entry.name);
    try {
      lstatSync(linkPath);
      unlinkSync(linkPath);
    } catch {
      // Link does not exist yet.
    }
    symlinkSync(entry.linkTarget, linkPath);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  linkMonorepoBins();
}
