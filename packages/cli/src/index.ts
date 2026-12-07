/**
 * @bcas/cli — Zero-external-dependency invariant verification, DAG linting,
 * selection bias auditing, live equation reporting, CSV export, benchmarking,
 * and headless SVG diagnostic visualization CLI (`aging-check`).
 */

export * from "./agent-cycle.ts";
export * from "./bundle.ts";
export * from "./check.ts";
export { type CliIo, runCli, runCliAsync } from "./cli.ts";
export * from "./commands.ts";
export * from "./config.ts";
export * from "./dev-server.ts";
export * from "./inspect.ts";
export * from "./ledger.ts";
export * from "./mockup.ts";
export * from "./onboarding.ts";
export * from "./patch.ts";
export * from "./patch-store.ts";
export * from "./plugin-start.ts";
export * from "./scaffold.ts";
export * from "./skill-gen.ts";
export * from "./svg.ts";
export * from "./workspace.ts";
