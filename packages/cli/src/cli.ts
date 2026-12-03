#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { AnalysisVarId, PhenotypeId } from "@bcas/core";
import type { SelectionPresetId } from "@bcas/stages";
import {
  type CommandOutcome,
  formatHelpText,
  runBenchCommand,
  runEquationsCommand,
  runEvaluateBiasCommand,
  runExportCommand,
  runLintCommand,
  runPreviewCommand,
  runTestCommand,
} from "./commands.ts";
import { CliConfigError } from "./config.ts";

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
  process.exitCode = runCli(process.argv.slice(2));
}
