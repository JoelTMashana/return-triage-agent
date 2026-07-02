#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const appRoot = path.resolve(__dirname, "..");
const originalResolveFilename = Module._resolveFilename;

process.chdir(appRoot);
registerTypeScriptLoader();
loadEnvLocal();

const { runReturnTriageGraph } = require("../lib/agent/orchestrator.ts");

main().catch((error) => {
  console.error(`\nTriage failed: ${error.message}`);
  process.exitCode = 1;
});

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }

  if (!args.input) {
    printHelp();
    process.exitCode = 1;
    return;
  }

  if (args.useLLM && !process.env.OPENAI_API_KEY) {
    throw new Error(
      "OPENAI_API_KEY was not found. Add it to .env.local or rerun with --offline.",
    );
  }

  const previousFacts = loadPreviousFacts(args);
  const result = await runReturnTriageGraph(args.input, {
    today: args.today,
    previousFacts,
    extraction: {
      useLLM: args.useLLM,
      fallbackOnError: false,
      model: args.model,
    },
    response: {
      useLLM: args.useLLM,
      fallbackOnError: false,
      model: args.model,
    },
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  printResult(result, args);
}

function parseArgs(argv) {
  const parsed = {
    help: false,
    inputParts: [],
    json: false,
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    previousFactsFile: undefined,
    previousFactsJson: undefined,
    today: undefined,
    useLLM: true,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
      continue;
    }

    if (arg === "--offline" || arg === "--no-llm") {
      parsed.useLLM = false;
      continue;
    }

    if (arg === "--json") {
      parsed.json = true;
      continue;
    }

    if (arg === "--today") {
      parsed.today = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg.startsWith("--today=")) {
      parsed.today = arg.slice("--today=".length);
      continue;
    }

    if (arg === "--model") {
      parsed.model = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg.startsWith("--model=")) {
      parsed.model = arg.slice("--model=".length);
      continue;
    }

    if (arg === "--previous-facts-json") {
      parsed.previousFactsJson = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg.startsWith("--previous-facts-json=")) {
      parsed.previousFactsJson = arg.slice("--previous-facts-json=".length);
      continue;
    }

    if (arg === "--previous-facts-file") {
      parsed.previousFactsFile = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg.startsWith("--previous-facts-file=")) {
      parsed.previousFactsFile = arg.slice("--previous-facts-file=".length);
      continue;
    }

    parsed.inputParts.push(arg);
  }

  return {
    help: parsed.help,
    input: parsed.inputParts.join(" ").trim(),
    json: parsed.json,
    model: parsed.model,
    previousFactsFile: parsed.previousFactsFile,
    previousFactsJson: parsed.previousFactsJson,
    today: parsed.today,
    useLLM: parsed.useLLM,
  };
}

function printResult(result, args) {
  printSection("Mode");
  console.log(args.useLLM ? `LLM (${args.model})` : "Offline deterministic fallback");

  if (args.today) {
    console.log(`Today: ${args.today}`);
  }

  if (args.previousFactsJson || args.previousFactsFile) {
    console.log("Memory: previous facts supplied");
  }

  printSection("Response");
  console.log(result.response.message);

  printSection("Facts");
  printObject(result.facts);

  if (args.previousFactsJson || args.previousFactsFile) {
    printSection("Latest Turn Facts");
    printObject(result.latestFacts);
  }

  printSection("Missing Info");
  printObject(result.missingInfo);

  if (result.decision) {
    printSection("Decision");
    printObject(result.decision);
  }

  if (result.routeInstructions) {
    printSection("Route Instructions");
    printObject(result.routeInstructions);
  }

  if (result.entitlementInstructions) {
    printSection("Entitlement Instructions");
    printObject(result.entitlementInstructions);
  }

  printSection("Trace");
  for (const [index, step] of result.trace.entries()) {
    console.log(`${index + 1}. ${step.node} - ${step.summary}`);
  }
}

function printObject(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printSection(title) {
  console.log(`\n${title}`);
  console.log("-".repeat(title.length));
}

function printHelp() {
  console.log(`
Run one returns triage request through the graph orchestrator.

Usage:
  npm.cmd run triage -- "I ordered a Samsung TV online three weeks ago and it has dead pixels"

Options:
  --offline          Use deterministic fallback extraction and response generation.
  --today YYYY-MM-DD Set the current date used for relative purchase dates.
  --model MODEL      Override OPENAI_MODEL for live LLM calls.
  --previous-facts-json JSON
                     Merge this previous facts object before policy checks.
  --previous-facts-file PATH
                     Read previous facts JSON from a file before policy checks.
  --json             Print the full orchestrator result as JSON.
  --help             Show this help.
`.trim());
}

function loadPreviousFacts(args) {
  if (args.previousFactsJson && args.previousFactsFile) {
    throw new Error(
      "Use either --previous-facts-json or --previous-facts-file, not both.",
    );
  }

  if (args.previousFactsJson) {
    return parsePreviousFactsJson(args.previousFactsJson);
  }

  if (args.previousFactsFile) {
    const factsPath = path.resolve(appRoot, args.previousFactsFile);
    return parsePreviousFactsJson(fs.readFileSync(factsPath, "utf8"));
  }

  return undefined;
}

function parsePreviousFactsJson(jsonText) {
  let parsed;

  try {
    parsed = JSON.parse(jsonText);
  } catch {
    parsed = parseLooseFactsObject(jsonText);
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof parsed.productCategory !== "string" ||
    typeof parsed.purchaseChannel !== "string" ||
    typeof parsed.returnReason !== "string"
  ) {
    throw new Error(
      "Previous facts JSON must contain productCategory, purchaseChannel, and returnReason.",
    );
  }

  return parsed;
}

function parseLooseFactsObject(value) {
  const text = value.trim();

  if (!text.startsWith("{") || !text.endsWith("}")) {
    throw new Error("Previous facts could not be parsed as JSON.");
  }

  return text
    .slice(1, -1)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((facts, part) => {
      const separatorIndex = part.indexOf(":");

      if (separatorIndex === -1) {
        throw new Error("Previous facts could not be parsed as JSON.");
      }

      const key = stripQuotes(part.slice(0, separatorIndex).trim());
      const rawValue = stripQuotes(part.slice(separatorIndex + 1).trim());
      facts[key] = parseLooseValue(rawValue);
      return facts;
    }, {});
}

function parseLooseValue(value) {
  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  return value;
}

function registerTypeScriptLoader() {
  Module._resolveFilename = function resolveFilename(
    request,
    parent,
    isMain,
    options,
  ) {
    if (request.startsWith("@/")) {
      return originalResolveFilename.call(
        this,
        path.join(appRoot, request.slice(2)),
        parent,
        isMain,
        options,
      );
    }

    return originalResolveFilename.call(this, request, parent, isMain, options);
  };

  require.extensions[".ts"] = function loadTypeScript(module, filename) {
    const source = fs.readFileSync(filename, "utf8");
    const output = ts.transpileModule(source, {
      compilerOptions: {
        esModuleInterop: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
      fileName: filename,
    });

    module._compile(output.outputText, filename);
  };
}

function loadEnvLocal() {
  const envPath = path.join(appRoot, ".env.local");

  if (!fs.existsSync(envPath)) {
    return;
  }

  const envText = fs.readFileSync(envPath, "utf8");

  for (const line of envText.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);

    if (!match || process.env[match[1]]) {
      continue;
    }

    process.env[match[1]] = stripQuotes(match[2]);
  }
}

function stripQuotes(value) {
  const trimmed = value.trim();

  if (
    (trimmed.startsWith("\"") && trimmed.endsWith("\"")) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}
