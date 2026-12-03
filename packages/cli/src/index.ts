/**
 * @bcas/cli — Zero-external-dependency invariant verification, DAG linting,
 * selection bias auditing, live equation reporting, CSV export, benchmarking,
 * and headless SVG diagnostic visualization CLI (`aging-check`).
 */

export { type CliIo, runCli } from "./cli.ts";
export * from "./commands.ts";
export * from "./config.ts";
export * from "./svg.ts";
