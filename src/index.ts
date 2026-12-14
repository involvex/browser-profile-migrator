#!/usr/bin/env bun
import { buildCli } from "./cli.ts";

const program = buildCli();

try {
  await program.parseAsync(process.argv);
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exitCode = 1;
}
