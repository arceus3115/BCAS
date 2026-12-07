#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  type AnalysisVarId,
  describeWorldEquations,
  type PhenotypeId,
  type WorldStratumPreset,
  type WorldSubgroupFilter,
} from "@bcas/core";
import type { SelectionPresetId } from "@bcas/stages";
import { runExecuteSpecCommand, runSpecCommand } from "./agent-cycle.ts";
import { runBundleHtmlCommand } from "./bundle.ts";
import { runCheckCommand } from "./check.ts";
import {
  type CommandOutcome,
  formatHelpText,
  runBenchCommand,
  runCompareWorldsCommand,
  runEquationsCommand,
  runEvaluateBiasCommand,
  runExportCommand,
  runLintCommand,
  runPreviewCommand,
  runTestCommand,
} from "./commands.ts";
import { CliConfigError, lintConfigFile, loadValidatedSettings } from "./config.ts";
import { startWorkspaceDevServer } from "./dev-server.ts";
import { runInspect } from "./inspect.ts";
import { runCompareCommand, runPromoteInsightCommand } from "./ledger.ts";
import { runMockupCommand, runMockupCompareCommand } from "./mockup.ts";
import { openInBrowser, runExperimentCommand, runStartWorkspaceSetup } from "./onboarding.ts";
import {
  getAttachedLabWorkspaceDirs,
  runPatchAttachCommand,
  runPatchCreateCommand,
  runPatchDetachCommand,
  runPatchDiffCommand,
  runPatchInspectCommand,
  runPatchListCommand,
  runPatchPromoteCommand,
  runPatchRemoveCommand,
  runPatchRevertCommand,
  runPatchStatusCommand,
  runPatchUseCommand,
} from "./patch.ts";
import { formatPluginStartText, runPluginStartSetup } from "./plugin-start.ts";
import { formatScaffoldText, runScaffold, type ScaffoldKind } from "./scaffold.ts";
import { runGenerateSkillDocsCommand, runInitAgentCommand } from "./skill-gen.ts";
import { formatInitWorkspaceText, loadWorkspace, runInitWorkspace } from "./workspace.ts";

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

const DEFAULT_IO: CliIo = {
  stdout: (text: string) => {
    process.stdout.write(text);
  },
  stderr: (text: string) => {
    process.stderr.write(text);
  },
};

function parseStrictIntFlag(flagName: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new CliConfigError(`Invalid integer for ${flagName}: "${raw}".`, 2);
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num)) {
    throw new CliConfigError(`Out-of-range integer for ${flagName}: "${raw}".`, 2);
  }
  return num;
}

function parseStrictNumberFlag(flagName: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new CliConfigError(`Invalid number for ${flagName}: "${raw}".`, 2);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    throw new CliConfigError(`Invalid finite number for ${flagName}: "${raw}".`, 2);
  }
  return num;
}

function emitOutcome(outcome: CommandOutcome, jsonMode: boolean, io: CliIo): number {
  if (jsonMode) {
    io.stdout(`${JSON.stringify(outcome.data, null, 2)}\n`);
  } else {
    io.stdout(outcome.text);
  }
  return outcome.exitCode;
}

function handleCliError(err: unknown, jsonMode: boolean, io: CliIo): number {
  if (err instanceof CliConfigError) {
    if (jsonMode) {
      io.stdout(
        `${JSON.stringify(
          {
            ok: false,
            error: err.message,
            exitCode: err.exitCode,
            issues: err.issues,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      io.stderr(`Error: ${err.message}\n`);
    }
    return err.exitCode;
  }

  const msg = err instanceof Error ? err.message : String(err);
  const isParseErr =
    err instanceof Error &&
    "code" in err &&
    typeof (err as { code?: unknown }).code === "string" &&
    (err as { code: string }).code.startsWith("ERR_PARSE_ARGS");
  const code = isParseErr ? 2 : 1;

  if (jsonMode) {
    io.stdout(`${JSON.stringify({ ok: false, error: msg, exitCode: code }, null, 2)}\n`);
  } else {
    io.stderr(`Error: ${msg}\n`);
  }
  return code;
}

/**
 * Execute `aging-check` CLI command arguments and return exit code (`0`, `1`, or `2`).
 */
export function runCli(argv: readonly string[], io: CliIo = DEFAULT_IO): number {
  if (argv.length === 0) {
    io.stderr(formatHelpText());
    return 1;
  }

  const first = argv[0] ?? "";
  if (first === "--help" || first === "-h" || first === "help") {
    io.stdout(formatHelpText());
    return 0;
  }

  if (first.startsWith("-")) {
    io.stderr(`Error: Unknown option "${first}". Run "aging-check --help" for usage.\n`);
    return 2;
  }

  const command = first;
  const subArgs = argv.slice(1);
  const wantsJson = subArgs.includes("--json");

  if (subArgs.includes("--help") || subArgs.includes("-h")) {
    io.stdout(formatHelpText());
    return 0;
  }

  try {
    switch (command) {
      case "test": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            config: { type: "string", short: "c" },
            diff: { type: "string", short: "d" },
            "write-scorecard": { type: "string" },
            "max-delta": { type: "string" },
            strict: { type: "boolean" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const maxDelta = parseStrictNumberFlag("--max-delta", parsed.values["max-delta"]);
        if (maxDelta !== undefined && maxDelta < 0) {
          throw new CliConfigError("--max-delta must be >= 0.", 2);
        }
        const outcome = runTestCommand({
          configPath: parsed.values.config,
          diffPath: parsed.values.diff,
          writeScorecardPath: parsed.values["write-scorecard"],
          maxDelta,
          strict: parsed.values.strict,
        });
        return emitOutcome(outcome, Boolean(parsed.values.json), io);
      }

      case "lint": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            config: { type: "string", short: "c" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const configPath = parsed.positionals[0] ?? parsed.values.config;
        if (!configPath) {
          throw new CliConfigError("Missing required <config.json> argument for lint.", 2);
        }
        if (parsed.positionals.length > 1) {
          throw new CliConfigError(`Unexpected positional argument "${parsed.positionals[1]}".`, 2);
        }
        const outcome = runLintCommand(configPath);
        return emitOutcome(outcome, Boolean(parsed.values.json), io);
      }

      case "evaluate-bias": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            preset: { type: "string", short: "p" },
            config: { type: "string", short: "c" },
            N: { type: "string" },
            basis: { type: "string" },
            x: { type: "string" },
            y: { type: "string" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const populationN = parseStrictIntFlag("--N", parsed.values.N);
        const basis = parsed.values.basis as "true" | "measured" | undefined;
        const outcome = runEvaluateBiasCommand({
          preset: parsed.values.preset as SelectionPresetId | undefined,
          configPath: parsed.values.config,
          populationN,
          criterionBasis: basis,
          xVar: parsed.values.x as AnalysisVarId | undefined,
          yVar: parsed.values.y as PhenotypeId | undefined,
        });
        return emitOutcome(outcome, Boolean(parsed.values.json), io);
      }

      case "equations": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            config: { type: "string", short: "c" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const outcome = runEquationsCommand({
          configPath: parsed.values.config,
        });
        return emitOutcome(outcome, Boolean(parsed.values.json), io);
      }

      case "export": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            out: { type: "string", short: "o" },
            config: { type: "string", short: "c" },
            preset: { type: "string", short: "p" },
            N: { type: "string" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (!parsed.values.out) {
          throw new CliConfigError("Missing required --out <dir> option for export.", 2);
        }
        const populationN = parseStrictIntFlag("--N", parsed.values.N);
        const outcome = runExportCommand({
          outDir: parsed.values.out,
          configPath: parsed.values.config,
          preset: parsed.values.preset as SelectionPresetId | undefined,
          populationN,
        });
        return emitOutcome(outcome, Boolean(parsed.values.json), io);
      }

      case "bench": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            runs: { type: "string", short: "r" },
            N: { type: "string" },
            config: { type: "string", short: "c" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const runs = parseStrictIntFlag("--runs", parsed.values.runs);
        const populationN = parseStrictIntFlag("--N", parsed.values.N);
        const outcome = runBenchCommand({
          runs,
          populationN,
          configPath: parsed.values.config,
        });
        return emitOutcome(outcome, Boolean(parsed.values.json), io);
      }

      case "preview": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            out: { type: "string", short: "o" },
            config: { type: "string", short: "c" },
            N: { type: "string" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (!parsed.values.out) {
          throw new CliConfigError("Missing required --out <dir> option for preview.", 2);
        }
        const populationN = parseStrictIntFlag("--N", parsed.values.N);
        const outcome = runPreviewCommand({
          outDir: parsed.values.out,
          configPath: parsed.values.config,
          populationN,
        });
        return emitOutcome(outcome, Boolean(parsed.values.json), io);
      }

      default: {
        io.stderr(
          `Error: Unknown command "${command}". Run "aging-check --help" for available commands.\n`,
        );
        return 2;
      }
    }
  } catch (err) {
    return handleCliError(err, wantsJson, io);
  }
}

/**
 * Async CLI entrypoint supporting workspace plugin loading (`init`, `inspect`,
 * `scaffold`, `check`) as well as all synchronous `aging-check` commands.
 */
export async function runCliAsync(
  argv: readonly string[],
  io: CliIo = DEFAULT_IO,
): Promise<number> {
  if (argv.length === 0) {
    io.stderr(formatHelpText());
    return 1;
  }

  const first = argv[0] ?? "";
  if (first === "--help" || first === "-h" || first === "help") {
    io.stdout(formatHelpText());
    return 0;
  }

  if (first.startsWith("-")) {
    io.stderr(`Error: Unknown option "${first}". Run "bcas --help" for usage.\n`);
    return 2;
  }

  const command = first;
  const subArgs = argv.slice(1);
  const wantsJson = subArgs.includes("--json");

  if (subArgs.includes("--help") || subArgs.includes("-h")) {
    io.stdout(formatHelpText());
    return 0;
  }

  try {
    switch (command) {
      case "init": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            name: { type: "string", short: "n" },
            field: { type: "string" },
            namespace: { type: "string" },
            author: { type: "string" },
            orcid: { type: "string" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.positionals.length > 1) {
          throw new CliConfigError(`Unexpected positional argument "${parsed.positionals[1]}".`, 2);
        }
        const out = runInitWorkspace({
          dir: parsed.positionals[0],
          name: parsed.values.name,
          field: parsed.values.field,
          namespace: parsed.values.namespace,
          author: parsed.values.author,
          orcid: parsed.values.orcid,
        });
        return emitOutcome(
          { exitCode: 0, text: formatInitWorkspaceText(out), data: out },
          Boolean(parsed.values.json),
          io,
        );
      }

      case "inspect": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            workspace: { type: "string", short: "w" },
            verbose: { type: "boolean", short: "v" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const topic = parsed.positionals[0];
        if (!topic) {
          throw new CliConfigError(
            "Missing inspect topic. Expected: chains, stages, checks, params, store, units, or impact.",
            2,
          );
        }
        if (parsed.positionals.length > 2) {
          throw new CliConfigError(`Unexpected positional argument "${parsed.positionals[2]}".`, 2);
        }
        const ws = await loadWorkspace(parsed.values.workspace);
        const res = runInspect(ws, {
          topic,
          target: parsed.positionals[1],
          verbose: Boolean(parsed.values.verbose),
        });
        return emitOutcome(
          { exitCode: 0, text: res.text, data: res.output },
          Boolean(parsed.values.json),
          io,
        );
      }

      case "scaffold": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            dir: { type: "string", short: "d" },
            workspace: { type: "string", short: "w" },
            wrap: { type: "string" },
            force: { type: "boolean" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const kind = parsed.positionals[0];
        const id = parsed.positionals[1];
        if (!kind || !id) {
          throw new CliConfigError("Usage: bcas scaffold <chain|stage|check> <id>", 2);
        }
        if (parsed.positionals.length > 2) {
          throw new CliConfigError(`Unexpected positional argument "${parsed.positionals[2]}".`, 2);
        }
        const ws = await loadWorkspace(parsed.values.workspace ?? parsed.values.dir);
        const out = runScaffold(ws, {
          kind,
          id,
          dir: parsed.values.dir,
          wrapStageId: parsed.values.wrap,
          force: Boolean(parsed.values.force),
        });
        return emitOutcome(
          { exitCode: 0, text: formatScaffoldText(out), data: out },
          Boolean(parsed.values.json),
          io,
        );
      }

      case "check": {
        const normalizedSubArgs: string[] = [];
        for (let i = 0; i < subArgs.length; i++) {
          const arg = subArgs[i];
          if (arg === undefined) continue;
          if (arg === "--sensitivity") {
            const next = subArgs[i + 1];
            if (!next || next.startsWith("-")) {
              normalizedSubArgs.push("--sensitivity", "__all__");
              continue;
            }
          }
          normalizedSubArgs.push(arg);
        }
        const parsed = parseArgs({
          args: normalizedSubArgs,
          allowPositionals: false,
          strict: true,
          options: {
            workspace: { type: "string", short: "w" },
            config: { type: "string", short: "c" },
            diff: { type: "string", short: "d" },
            "write-scorecard": { type: "string" },
            "max-delta": { type: "string" },
            N: { type: "string" },
            fast: { type: "boolean" },
            full: { type: "boolean" },
            compact: { type: "boolean" },
            verbose: { type: "boolean", short: "v" },
            strict: { type: "boolean" },
            sweep: { type: "string" },
            sensitivity: { type: "string" },
            save: { type: "string" },
            draft: { type: "boolean" },
            hypothesis: { type: "string" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.values.fast && parsed.values.full) {
          throw new CliConfigError("Cannot pass both --fast and --full.", 2);
        }
        const populationN = parseStrictIntFlag("--N", parsed.values.N);
        const maxDelta = parseStrictNumberFlag("--max-delta", parsed.values["max-delta"]);
        if (maxDelta !== undefined && maxDelta < 0) {
          throw new CliConfigError("--max-delta must be >= 0.", 2);
        }
        const ws = await loadWorkspace(parsed.values.workspace);
        const compact =
          parsed.values.verbose === true
            ? false
            : (parsed.values.compact ?? ws.config.verbosity !== "verbose");
        const sensOpt = parsed.values.sensitivity === "__all__" ? true : parsed.values.sensitivity;
        const out = runCheckCommand({
          configPath: parsed.values.config,
          diffPath: parsed.values.diff,
          writeScorecardPath: parsed.values["write-scorecard"],
          maxDelta,
          strict: parsed.values.strict,
          fast: parsed.values.fast,
          full: parsed.values.full,
          populationN,
          compact,
          sweep: parsed.values.sweep,
          sensitivity: sensOpt,
          saveSlug: parsed.values.save,
          draft: parsed.values.draft,
          hypothesis: parsed.values.hypothesis,
          workspace: ws,
        });
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "compare": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            workspace: { type: "string", short: "w" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const runA = parsed.positionals[0];
        const runB = parsed.positionals[1];
        if (!runA || !runB || parsed.positionals.length > 2) {
          throw new CliConfigError("Usage: bcas compare <runA|baseline> <runB>", 2);
        }
        const ws = await loadWorkspace(parsed.values.workspace);
        const out = runCompareCommand({ runA, runB, workspace: ws });
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "promote-insight": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            title: { type: "string", short: "t" },
            puzzle: { type: "boolean" },
            notes: { type: "string" },
            workspace: { type: "string", short: "w" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const runRef = parsed.positionals[0];
        if (!runRef || !parsed.values.title) {
          throw new CliConfigError(
            'Usage: bcas promote-insight <runId-or-slug> --title "..." [--puzzle] [--notes "..."]',
            2,
          );
        }
        const ws = await loadWorkspace(parsed.values.workspace);
        const out = runPromoteInsightCommand({
          runRef,
          title: parsed.values.title,
          puzzle: parsed.values.puzzle,
          notes: parsed.values.notes,
          workspace: ws,
        });
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "mockup": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            out: { type: "string", short: "o" },
            compare: { type: "boolean" },
            strata: { type: "string" },
            falsifiable: { type: "string" },
            open: { type: "boolean" },
            workspace: { type: "string", short: "w" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.values.help) {
          io.stdout(formatHelpText());
          return 0;
        }
        const strataRaw = parsed.values.strata;
        if (
          strataRaw !== undefined &&
          strataRaw !== "cohorts" &&
          strataRaw !== "sex" &&
          strataRaw !== "apoe" &&
          strataRaw !== "age_bands"
        ) {
          throw new CliConfigError(
            `Invalid --strata "${strataRaw}". Expected one of: cohorts, sex, apoe, age_bands.`,
            2,
          );
        }
        const ws = await loadWorkspace(parsed.values.workspace);
        if (parsed.values.compare) {
          const [runRefA, runRefB] = parsed.positionals;
          if (!runRefA || !runRefB) {
            throw new CliConfigError(
              "Usage: bcas mockup --compare <runA> <runB> [--strata <cohorts|sex|apoe|age_bands>] [--out <dir>] [--open]",
              2,
            );
          }
          const out = runMockupCompareCommand({
            runRefA,
            runRefB,
            outDir: parsed.values.out,
            strataPreset: strataRaw as WorldStratumPreset | undefined,
            workspace: ws,
          });
          if (parsed.values.open) openInBrowser(out.data.htmlPath);
          return emitOutcome(out, Boolean(parsed.values.json), io);
        }
        const runRef = parsed.positionals[0];
        if (!runRef) {
          throw new CliConfigError(
            "Usage: bcas mockup <runId-or-slug> [--strata <cohorts|sex|apoe|age_bands>] [--falsifiable <text>] [--out <dir>] [--open]",
            2,
          );
        }
        const out = runMockupCommand({
          runRef,
          outDir: parsed.values.out,
          strataPreset: strataRaw as WorldStratumPreset | undefined,
          falsifiablePrediction: parsed.values.falsifiable,
          workspace: ws,
        });
        if (parsed.values.open) openInBrowser(out.data.htmlPath);
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "bundle": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            workspace: { type: "string", short: "w" },
            patch: { type: "string" },
            run: { type: "string" },
            set: { type: "string", short: "s", multiple: true },
            title: { type: "string" },
            out: { type: "string", short: "o" },
            "patch-dir": { type: "string" },
            "web-dist": { type: "string" },
            open: { type: "boolean" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.values.help) {
          io.stdout(formatHelpText());
          return 0;
        }
        const out = await runBundleHtmlCommand({
          workspaceDir: parsed.values.workspace ?? parsed.positionals[0],
          patchRef: parsed.values.patch,
          runRef: parsed.values.run,
          sets: parsed.values.set,
          title: parsed.values.title,
          outPath: parsed.values.out,
          patchRegistryDir: parsed.values["patch-dir"],
          webDistDir: parsed.values["web-dist"],
          open: Boolean(parsed.values.open),
        });
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "spec": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            type: { type: "string", short: "t" },
            hypothesis: { type: "string" },
            citation: { type: "string" },
            target: { type: "string" },
            workspace: { type: "string", short: "w" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const slug = parsed.positionals[0];
        if (!slug || !parsed.values.type || !parsed.values.hypothesis) {
          throw new CliConfigError(
            'Usage: bcas spec <slug> --type <chain|stage|check> --hypothesis "..." [--citation "..."] [--target <id>]',
            2,
          );
        }
        const out = await runSpecCommand({
          slug,
          type: parsed.values.type,
          hypothesis: parsed.values.hypothesis,
          citation: parsed.values.citation,
          target: parsed.values.target,
          workspaceDir: parsed.values.workspace,
        });
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "run-spec": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            worktree: { type: "boolean" },
            harness: { type: "string" },
            "harness-cmd": { type: "string" },
            "dry-run": { type: "boolean" },
            draft: { type: "boolean" },
            workspace: { type: "string", short: "w" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const specPath = parsed.positionals[0];
        if (!specPath) {
          throw new CliConfigError(
            "Usage: bcas run-spec <specPath> [--worktree] [--harness <name>] [--harness-cmd <cmd>] [--dry-run] [--draft]",
            2,
          );
        }
        const out = await runExecuteSpecCommand({
          specPath,
          worktree: parsed.values.worktree,
          harness: parsed.values.harness,
          harnessCmd: parsed.values["harness-cmd"],
          dryRun: parsed.values["dry-run"],
          draft: parsed.values.draft,
          workspaceDir: parsed.values.workspace,
        });
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "generate-skill-docs": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            out: { type: "string", short: "o" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const out = runGenerateSkillDocsCommand(parsed.values.out);
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "init-agent": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            target: { type: "string", short: "t" },
            dir: { type: "string", short: "d" },
            workspace: { type: "string", short: "w" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const out = runInitAgentCommand({
          target: parsed.values.target,
          dir: parsed.values.dir,
          workspaceDir: parsed.values.workspace,
        });
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "plugin": {
        const [subCmd, ...rest] = subArgs;
        const pluginHelp = [
          "Usage: bcas plugin start [dir] [options]",
          "",
          "Pre-defined turnkey plugin setup & launch:",
          "  --chain <id> | --stage <id> | --check <id>   Scaffold a starter plugin",
          "  --type <chain|stage|check> --id <id>         Explicit type + id form",
          "  --wrap <stageId>                             Optional stage target to wrap",
          '  --hypothesis "..."                           Create science spec in ledger/specs/',
          '  --citation "..."                             Primary empirical citation',
          "  --name <lab-name>                            Workspace display name",
          "  --field <field> --namespace <lab>            Federated lab identity",
          "  --author <name> --orcid <id>                 Optional author metadata",
          "  --agent-target <skill|mcp|rules|all>         Agent setup target (default: all)",
          "  --no-agent                                   Skip configuring agent assets",
          "  --attach [--registry-dir <dir>]              Attach lab to federated patch registry",
          "  --force                                      Overwrite existing plugin/spec files",
          "  --setup-only | --no-serve                    Complete setup without starting server",
          "  --port <int> --web-dist <dir> --no-open      Dev server options",
          "  --dry-run --json                             Dry run / JSON output",
          "",
        ].join("\n");

        if (!subCmd || subCmd === "--help" || subCmd === "-h") {
          io.stdout(pluginHelp);
          return 0;
        }
        if (subCmd !== "start") {
          throw new CliConfigError(`Unknown plugin subcommand "${subCmd}". Expected: start.`, 2);
        }

        const parsed = parseArgs({
          args: [...rest],
          allowPositionals: true,
          strict: true,
          options: {
            name: { type: "string", short: "n" },
            field: { type: "string" },
            namespace: { type: "string" },
            author: { type: "string" },
            orcid: { type: "string" },
            chain: { type: "string" },
            stage: { type: "string" },
            check: { type: "string" },
            type: { type: "string", short: "t" },
            id: { type: "string" },
            wrap: { type: "string" },
            hypothesis: { type: "string" },
            citation: { type: "string" },
            "agent-target": { type: "string" },
            "no-agent": { type: "boolean" },
            attach: { type: "boolean" },
            "registry-dir": { type: "string" },
            force: { type: "boolean" },
            "setup-only": { type: "boolean" },
            "no-serve": { type: "boolean" },
            port: { type: "string", short: "p" },
            "web-dist": { type: "string" },
            "no-open": { type: "boolean" },
            "dry-run": { type: "boolean" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.values.help) {
          io.stdout(pluginHelp);
          return 0;
        }

        const shorthands: { readonly kind: ScaffoldKind; readonly id: string }[] = [];
        if (parsed.values.chain !== undefined) {
          shorthands.push({ kind: "chain", id: parsed.values.chain });
        }
        if (parsed.values.stage !== undefined) {
          shorthands.push({ kind: "stage", id: parsed.values.stage });
        }
        if (parsed.values.check !== undefined) {
          shorthands.push({ kind: "check", id: parsed.values.check });
        }
        if (shorthands.length > 1) {
          throw new CliConfigError("Pass only one of --chain, --stage, or --check.", 2);
        }

        let pluginType: ScaffoldKind | undefined;
        let pluginId: string | undefined;
        if (shorthands.length === 1) {
          const sh = shorthands[0] as { readonly kind: ScaffoldKind; readonly id: string };
          if (parsed.values.type !== undefined && parsed.values.type.toLowerCase() !== sh.kind) {
            throw new CliConfigError(
              `Conflicting flags: --${sh.kind} cannot be combined with --type ${parsed.values.type}.`,
              2,
            );
          }
          if (parsed.values.id !== undefined && parsed.values.id !== sh.id) {
            throw new CliConfigError(
              `Conflicting flags: --${sh.kind} ${sh.id} cannot be combined with --id ${parsed.values.id}.`,
              2,
            );
          }
          pluginType = sh.kind;
          pluginId = sh.id;
        } else {
          if (parsed.values.type !== undefined) {
            const rawType = parsed.values.type.trim().toLowerCase();
            if (rawType !== "chain" && rawType !== "stage" && rawType !== "check") {
              throw new CliConfigError(
                `Invalid --type "${parsed.values.type}". Expected "chain", "stage", or "check".`,
                2,
              );
            }
            pluginType = rawType;
          }
          pluginId = parsed.values.id;
        }

        const port = parseStrictIntFlag("--port", parsed.values.port) ?? 4173;
        if (port < 0 || port > 65535) {
          throw new CliConfigError(`Invalid --port "${port}": expected integer in [0, 65535].`, 2);
        }

        const res = await runPluginStartSetup({
          dir: parsed.positionals[0],
          name: parsed.values.name,
          field: parsed.values.field,
          namespace: parsed.values.namespace,
          author: parsed.values.author,
          orcid: parsed.values.orcid,
          pluginType,
          pluginId,
          wrapStageId: parsed.values.wrap,
          hypothesis: parsed.values.hypothesis,
          citation: parsed.values.citation,
          agentTarget: parsed.values["agent-target"],
          configureAgent: !parsed.values["no-agent"],
          attach: Boolean(parsed.values.attach),
          patchRegistryDir: parsed.values["registry-dir"],
          force: Boolean(parsed.values.force),
          setupOnly: Boolean(parsed.values["setup-only"] || parsed.values["no-serve"]),
          dryRun: Boolean(parsed.values["dry-run"]),
          port,
          webDistDir: parsed.values["web-dist"],
          open: !parsed.values["no-open"],
        });

        if (!res.serving) {
          return emitOutcome(
            {
              exitCode: 0,
              text: formatPluginStartText(res.summary),
              data: res.summary,
            },
            Boolean(parsed.values.json),
            io,
          );
        }

        io.stdout(
          `${formatPluginStartText(res.summary)}` +
            `Manifest  : ${new URL("/workspace/manifest.json", res.running.url).href}\n` +
            `Press Ctrl+C to stop.\n`,
        );
        await new Promise<void>((resolveWait) => {
          const shutdown = () => {
            void res.running.close().finally(resolveWait);
          };
          process.once("SIGINT", shutdown);
          process.once("SIGTERM", shutdown);
        });
        return 0;
      }

      case "start": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            name: { type: "string", short: "n" },
            port: { type: "string", short: "p" },
            "web-dist": { type: "string" },
            "no-open": { type: "boolean" },
            "dry-run": { type: "boolean" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.values.help) {
          io.stdout(formatHelpText());
          return 0;
        }
        const port = parseStrictIntFlag("--port", parsed.values.port) ?? 4173;
        if (port < 0 || port > 65535) {
          throw new CliConfigError(`Invalid --port "${port}": expected integer in [0, 65535].`, 2);
        }
        const res = await runStartWorkspaceSetup({
          dir: parsed.positionals[0],
          name: parsed.values.name,
          port,
          webDistDir: parsed.values["web-dist"],
          open: !parsed.values["no-open"],
          dryRun: Boolean(parsed.values["dry-run"]),
        });
        if (res.dryRun) {
          const text =
            `BCAS Start (dry-run)\n` +
            `Workspace : ${res.summary.workspaceDir}${res.summary.initializedNow ? " (initialized)" : " (existing)"}\n` +
            `URL       : ${res.summary.url}\n`;
          return emitOutcome(
            { exitCode: 0, text, data: res.summary },
            Boolean(parsed.values.json),
            io,
          );
        }
        io.stdout(
          `BCAS Lab Cockpit Ready at ${res.running.url}${res.openedInBrowser ? " (opened in browser)" : ""}\n` +
            `Workspace : ${res.running.workspaceDir}${res.summary.initializedNow ? " (newly initialized)" : ""}\n` +
            `Manifest  : ${new URL("/workspace/manifest.json", res.running.url).href}\n` +
            `Press Ctrl+C to stop.\n`,
        );
        await new Promise<void>((resolveWait) => {
          const shutdown = () => {
            void res.running.close().finally(resolveWait);
          };
          process.once("SIGINT", shutdown);
          process.once("SIGTERM", shutdown);
        });
        return 0;
      }

      case "experiment": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            set: { type: "string", short: "s", multiple: true },
            slug: { type: "string" },
            full: { type: "boolean" },
            N: { type: "string" },
            sweep: { type: "string" },
            sensitivity: { type: "string" },
            strata: { type: "string" },
            falsifiable: { type: "string" },
            out: { type: "string", short: "o" },
            open: { type: "boolean" },
            workspace: { type: "string", short: "w" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.values.help) {
          io.stdout(formatHelpText());
          return 0;
        }
        const hypothesis = parsed.positionals.join(" ").trim();
        if (!hypothesis) {
          throw new CliConfigError(
            'Usage: bcas experiment "<hypothesis>" [--set key=val ...] [--sweep ...] [--strata ...] [--full] [--open]',
            2,
          );
        }
        const strataRaw = parsed.values.strata;
        if (
          strataRaw !== undefined &&
          strataRaw !== "cohorts" &&
          strataRaw !== "sex" &&
          strataRaw !== "apoe" &&
          strataRaw !== "age_bands"
        ) {
          throw new CliConfigError(
            `Invalid --strata "${strataRaw}". Expected one of: cohorts, sex, apoe, age_bands.`,
            2,
          );
        }
        const ws = await loadWorkspace(parsed.values.workspace);
        const out = runExperimentCommand({
          hypothesis,
          sets: parsed.values.set,
          slug: parsed.values.slug,
          full: Boolean(parsed.values.full),
          populationN: parseStrictIntFlag("--N", parsed.values.N),
          sweep: parsed.values.sweep,
          sensitivity: parsed.values.sensitivity,
          strataPreset: strataRaw as WorldStratumPreset | undefined,
          falsifiablePrediction: parsed.values.falsifiable,
          outDir: parsed.values.out,
          open: Boolean(parsed.values.open),
          workspace: ws,
        });
        return emitOutcome(out, Boolean(parsed.values.json), io);
      }

      case "dev": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            workspace: { type: "string", short: "w" },
            port: { type: "string", short: "p" },
            "web-dist": { type: "string" },
            open: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.values.help) {
          io.stdout(formatHelpText());
          return 0;
        }
        const workspaceDir = parsed.values.workspace ?? parsed.positionals[0] ?? process.cwd();
        const port = parseStrictIntFlag("--port", parsed.values.port) ?? 4173;
        if (port < 0 || port > 65535) {
          throw new CliConfigError(`Invalid --port "${port}": expected integer in [0, 65535].`, 2);
        }
        const running = await startWorkspaceDevServer({
          workspaceDir,
          port,
          webDistDir: parsed.values["web-dist"],
        });
        const opened = parsed.values.open ? openInBrowser(running.url) : false;
        io.stdout(
          `BCAS Workspace Dev Server running at ${running.url}${opened ? " (opened in browser)" : ""}\n` +
            `Workspace: ${running.workspaceDir}\n` +
            `Manifest : ${new URL("/workspace/manifest.json", running.url).href}\n` +
            `Press Ctrl+C to stop.\n`,
        );
        await new Promise<void>((resolveWait) => {
          const shutdown = () => {
            void running.close().finally(resolveWait);
          };
          process.once("SIGINT", shutdown);
          process.once("SIGTERM", shutdown);
        });
        return 0;
      }

      case "lint": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: true,
          strict: true,
          options: {
            config: { type: "string", short: "c" },
            workspace: { type: "string", short: "w" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        const configPath = parsed.positionals[0] ?? parsed.values.config;
        if (!configPath) {
          throw new CliConfigError("Missing required <config.json> argument for lint.", 2);
        }
        if (parsed.values.workspace) {
          const ws = await loadWorkspace(parsed.values.workspace);
          const report = lintConfigFile(configPath, {
            chainRegistry: ws.chainRegistry,
            stageRegistry: ws.stageRegistry,
          });
          const status = report.ok ? "VALID" : "INVALID";
          const text = `BCAS Config Lint (${report.file})\nFormat: ${report.format} | Errors: ${report.errorCount} | Warnings: ${report.warningCount}\nResult: ${status}\n`;
          return emitOutcome(
            { exitCode: report.ok ? 0 : 1, text, data: report },
            Boolean(parsed.values.json),
            io,
          );
        }
        return runCli(argv, io);
      }

      case "equations": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            config: { type: "string", short: "c" },
            workspace: { type: "string", short: "w" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.values.workspace || getAttachedLabWorkspaceDirs().length > 0) {
          const ws = await loadWorkspace(parsed.values.workspace);
          const loaded = loadValidatedSettings(parsed.values.config, {
            chainRegistry: ws.chainRegistry,
            stageRegistry: ws.stageRegistry,
          });
          const eq = describeWorldEquations(loaded.settings.world, ws.chainRegistry);
          return emitOutcome(
            {
              exitCode: 0,
              text: `${eq.text}\n`,
              data: {
                ok: true,
                configPath: loaded.configPath,
                chains: eq.chains,
                equations: eq,
                text: eq.text,
              },
            },
            Boolean(parsed.values.json),
            io,
          );
        }
        return runCli(argv, io);
      }

      case "compare-worlds": {
        const parsed = parseArgs({
          args: [...subArgs],
          allowPositionals: false,
          strict: true,
          options: {
            config: { type: "string", short: "c" },
            workspace: { type: "string", short: "w" },
            "baseline-patch": { type: "string" },
            "candidate-patch": { type: "string" },
            N: { type: "string" },
            seed: { type: "string" },
            "age-min": { type: "string" },
            "age-max": { type: "string" },
            "birth-min": { type: "string" },
            "birth-max": { type: "string" },
            sex: { type: "string" },
            "all-lives": { type: "boolean" },
            strata: { type: "string" },
            "no-checks": { type: "boolean" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" },
          },
        });
        if (parsed.values.help) {
          io.stdout(formatHelpText());
          return 0;
        }
        const rawCand = parsed.values["candidate-patch"];
        if (!rawCand) {
          throw new CliConfigError("compare-worlds requires --candidate-patch <json>.", 2);
        }
        const parsePatchJson = (raw: string, flag: string): Record<string, unknown> => {
          let parsedObj: unknown;
          try {
            parsedObj = JSON.parse(raw);
          } catch (err) {
            throw new CliConfigError(
              `Invalid JSON for ${flag}: ${err instanceof Error ? err.message : String(err)}`,
              2,
            );
          }
          if (typeof parsedObj !== "object" || parsedObj === null || Array.isArray(parsedObj)) {
            throw new CliConfigError(`${flag} must be a JSON object.`, 2);
          }
          return parsedObj as Record<string, unknown>;
        };
        const candidatePatch = parsePatchJson(rawCand, "--candidate-patch");
        const baselinePatch = parsed.values["baseline-patch"]
          ? parsePatchJson(parsed.values["baseline-patch"], "--baseline-patch")
          : undefined;

        const sexRaw = parsed.values.sex;
        if (sexRaw !== undefined && sexRaw !== "women" && sexRaw !== "men") {
          throw new CliConfigError(`Invalid --sex "${sexRaw}". Expected "women" or "men".`, 2);
        }
        const strataRaw = parsed.values.strata;
        if (
          strataRaw !== undefined &&
          strataRaw !== "cohorts" &&
          strataRaw !== "sex" &&
          strataRaw !== "apoe" &&
          strataRaw !== "age_bands"
        ) {
          throw new CliConfigError(
            `Invalid --strata "${strataRaw}". Expected one of: cohorts, sex, apoe, age_bands.`,
            2,
          );
        }

        const ageMin = parseStrictNumberFlag("--age-min", parsed.values["age-min"]);
        const ageMax = parseStrictNumberFlag("--age-max", parsed.values["age-max"]);
        const birthYearMin = parseStrictIntFlag("--birth-min", parsed.values["birth-min"]);
        const birthYearMax = parseStrictIntFlag("--birth-max", parsed.values["birth-max"]);
        const subgroup: WorldSubgroupFilter = {
          ...(ageMin !== undefined ? { ageMin } : {}),
          ...(ageMax !== undefined ? { ageMax } : {}),
          ...(birthYearMin !== undefined ? { birthYearMin } : {}),
          ...(birthYearMax !== undefined ? { birthYearMax } : {}),
          ...(sexRaw !== undefined ? { sex: sexRaw } : {}),
          ...(parsed.values["all-lives"] ? { aliveOnly: false } : {}),
        };

        const ws =
          parsed.values.workspace || getAttachedLabWorkspaceDirs().length > 0
            ? await loadWorkspace(parsed.values.workspace)
            : undefined;
        const outcome = runCompareWorldsCommand({
          configPath: parsed.values.config,
          baselinePatch,
          candidatePatch,
          populationN: parseStrictIntFlag("--N", parsed.values.N),
          seed: parseStrictIntFlag("--seed", parsed.values.seed),
          subgroup,
          strataPreset: strataRaw as WorldStratumPreset | undefined,
          includeScorecard: !parsed.values["no-checks"],
          chainRegistry: ws?.chainRegistry,
          realityCheckRegistry: ws?.realityCheckRegistry,
        });
        return emitOutcome(outcome, Boolean(parsed.values.json), io);
      }

      case "patch": {
        const sub = subArgs[0];
        if (!sub || sub === "--help" || sub === "-h") {
          io.stdout(formatHelpText());
          return 0;
        }
        const rest = subArgs.slice(1);
        switch (sub) {
          case "status": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: false,
              strict: true,
              options: {
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            return emitOutcome(
              runPatchStatusCommand({ registryDir: parsed.values["patch-dir"] }),
              Boolean(parsed.values.json),
              io,
            );
          }

          case "list":
          case "ls": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: false,
              strict: true,
              options: {
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            return emitOutcome(
              runPatchListCommand({ registryDir: parsed.values["patch-dir"] }),
              Boolean(parsed.values.json),
              io,
            );
          }

          case "inspect":
          case "show": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            const id = parsed.positionals[0];
            if (!id) {
              throw new CliConfigError("Usage: bcas patch inspect <patchId>", 2);
            }
            return emitOutcome(
              runPatchInspectCommand(id, { registryDir: parsed.values["patch-dir"] }),
              Boolean(parsed.values.json),
              io,
            );
          }

          case "diff": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            const fromId = parsed.positionals[0];
            const toId = parsed.positionals[1];
            if (!fromId || !toId) {
              throw new CliConfigError("Usage: bcas patch diff <patchA> <patchB>", 2);
            }
            return emitOutcome(
              runPatchDiffCommand(fromId, toId, { registryDir: parsed.values["patch-dir"] }),
              Boolean(parsed.values.json),
              io,
            );
          }

          case "create": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                id: { type: "string" },
                field: { type: "string" },
                namespace: { type: "string" },
                name: { type: "string" },
                version: { type: "string" },
                author: { type: "string" },
                orcid: { type: "string" },
                alias: { type: "string" },
                kind: { type: "string" },
                base: { type: "string" },
                "from-run": { type: "string" },
                "from-config": { type: "string" },
                "from-workspace": { type: "string" },
                set: { type: "string", multiple: true },
                title: { type: "string" },
                description: { type: "string" },
                stable: { type: "boolean" },
                use: { type: "boolean" },
                "allow-unverified": { type: "boolean" },
                workspace: { type: "string", short: "w" },
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            const kindRaw = parsed.values.kind;
            if (kindRaw !== undefined && kindRaw !== "core" && kindRaw !== "lab") {
              throw new CliConfigError(`Invalid --kind "${kindRaw}". Expected "core" or "lab".`, 2);
            }
            const outcome = await runPatchCreateCommand({
              id: parsed.values.id ?? parsed.positionals[0],
              field: parsed.values.field,
              namespace: parsed.values.namespace,
              name: parsed.values.name,
              version: parsed.values.version,
              author: parsed.values.author,
              orcid: parsed.values.orcid,
              alias: parsed.values.alias,
              patchKind: kindRaw,
              basePatchId: parsed.values.base,
              fromRun: parsed.values["from-run"],
              fromConfig: parsed.values["from-config"],
              fromWorkspace: parsed.values["from-workspace"],
              sets: parsed.values.set,
              title: parsed.values.title,
              description: parsed.values.description,
              stable: Boolean(parsed.values.stable),
              use: Boolean(parsed.values.use),
              allowUnverified: Boolean(parsed.values["allow-unverified"]),
              workspaceDir: parsed.values.workspace,
              registryDir: parsed.values["patch-dir"],
            });
            return emitOutcome(outcome, Boolean(parsed.values.json), io);
          }

          case "use": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            const id = parsed.positionals[0];
            if (!id) {
              throw new CliConfigError("Usage: bcas patch use <patchId>", 2);
            }
            return emitOutcome(
              runPatchUseCommand(id, { registryDir: parsed.values["patch-dir"] }),
              Boolean(parsed.values.json),
              io,
            );
          }

          case "promote": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                verify: { type: "boolean" },
                use: { type: "boolean" },
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            const id = parsed.positionals[0];
            if (!id) {
              throw new CliConfigError("Usage: bcas patch promote <patchId> [--verify] [--use]", 2);
            }
            const outcome = await runPatchPromoteCommand(id, {
              verify: Boolean(parsed.values.verify),
              use: Boolean(parsed.values.use),
              registryDir: parsed.values["patch-dir"],
            });
            return emitOutcome(outcome, Boolean(parsed.values.json), io);
          }

          case "revert":
          case "rollback": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                "detach-labs": { type: "boolean" },
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            return emitOutcome(
              runPatchRevertCommand({
                targetId: parsed.positionals[0],
                detachLabs: Boolean(parsed.values["detach-labs"]),
                registryDir: parsed.values["patch-dir"],
              }),
              Boolean(parsed.values.json),
              io,
            );
          }

          case "attach": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                id: { type: "string" },
                field: { type: "string" },
                namespace: { type: "string" },
                name: { type: "string" },
                version: { type: "string" },
                author: { type: "string" },
                orcid: { type: "string" },
                title: { type: "string" },
                set: { type: "string", multiple: true },
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            const target = parsed.positionals[0];
            if (!target) {
              throw new CliConfigError(
                "Usage: bcas patch attach <workspaceDir | labPatchRef> [--id <field>.<ns>/<name>@<ver>] [--field <f> --namespace <ns>] [--set k=v ...]",
                2,
              );
            }
            const outcome = await runPatchAttachCommand({
              target,
              id: parsed.values.id,
              field: parsed.values.field,
              namespace: parsed.values.namespace,
              name: parsed.values.name,
              version: parsed.values.version,
              author: parsed.values.author,
              orcid: parsed.values.orcid,
              title: parsed.values.title,
              sets: parsed.values.set,
              registryDir: parsed.values["patch-dir"],
            });
            return emitOutcome(outcome, Boolean(parsed.values.json), io);
          }

          case "detach": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            const labId = parsed.positionals[0];
            if (!labId) {
              throw new CliConfigError("Usage: bcas patch detach <labPatchId>", 2);
            }
            return emitOutcome(
              runPatchDetachCommand(labId, { registryDir: parsed.values["patch-dir"] }),
              Boolean(parsed.values.json),
              io,
            );
          }

          case "remove":
          case "delete":
          case "rm": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                "purge-files": { type: "boolean" },
                "patch-dir": { type: "string" },
                json: { type: "boolean" },
              },
            });
            const patchId = parsed.positionals[0];
            if (!patchId) {
              throw new CliConfigError("Usage: bcas patch remove <patchId> [--purge-files]", 2);
            }
            return emitOutcome(
              runPatchRemoveCommand(patchId, {
                purgeFiles: Boolean(parsed.values["purge-files"]),
                registryDir: parsed.values["patch-dir"],
              }),
              Boolean(parsed.values.json),
              io,
            );
          }

          case "export-html": {
            const parsed = parseArgs({
              args: [...rest],
              allowPositionals: true,
              strict: true,
              options: {
                workspace: { type: "string", short: "w" },
                run: { type: "string" },
                set: { type: "string", short: "s", multiple: true },
                title: { type: "string" },
                out: { type: "string", short: "o" },
                "patch-dir": { type: "string" },
                "web-dist": { type: "string" },
                open: { type: "boolean" },
                json: { type: "boolean" },
              },
            });
            const out = await runBundleHtmlCommand({
              patchRef: parsed.positionals[0],
              workspaceDir: parsed.values.workspace,
              runRef: parsed.values.run,
              sets: parsed.values.set,
              title: parsed.values.title,
              outPath: parsed.values.out,
              patchRegistryDir: parsed.values["patch-dir"],
              webDistDir: parsed.values["web-dist"],
              open: Boolean(parsed.values.open),
            });
            return emitOutcome(out, Boolean(parsed.values.json), io);
          }

          default:
            throw new CliConfigError(
              `Unknown patch subcommand "${sub}". Expected one of: status, list, inspect, diff, create, use, promote, revert, attach, detach, remove, export-html.`,
              2,
            );
        }
      }

      default:
        return runCli(argv, io);
    }
  } catch (err) {
    return handleCliError(err, wantsJson, io);
  }
}

function isExecutedDirectly(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    return realpathSync(entryArg) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  process.exitCode = await runCliAsync(process.argv.slice(2));
}
