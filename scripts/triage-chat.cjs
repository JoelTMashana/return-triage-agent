#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const readline = require("node:readline/promises");
const ts = require("typescript");

const appRoot = path.resolve(__dirname, "..");
const originalResolveFilename = Module._resolveFilename;

process.chdir(appRoot);
registerTypeScriptLoader();
loadEnvLocal();

const { runReturnTriageGraph } = require("../lib/agent/orchestrator.ts");

main().catch((error) => {
  console.error(`\nTriage chat failed: ${error.message}`);
  process.exitCode = 1;
});

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }

  if (args.useLLM && !process.env.OPENAI_API_KEY) {
    throw new Error(
      "OPENAI_API_KEY was not found. Add it to .env.local or rerun with --offline.",
    );
  }

  let previousFacts;
  let lastResult;
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: process.stdin.isTTY,
  });

  printIntro(args);

  try {
    if (process.stdin.isTTY) {
      while (true) {
        const line = await rl.question("You> ");
        const shouldContinue = await handleLine(line);

        if (!shouldContinue) {
          break;
        }
      }
    } else {
      for await (const line of rl) {
        const shouldContinue = await handleLine(line);

        if (!shouldContinue) {
          break;
        }
      }
    }
  } finally {
    rl.close();
  }

  async function handleLine(line) {
    const input = line.trim();

    if (!input) {
      return true;
    }

    if (input.startsWith("/")) {
      return handleCommand(input);
    }

    if (process.stdin.isTTY) {
      console.log("Agent is processing...");
    }

    lastResult = await runReturnTriageGraph(input, {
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
    previousFacts = lastResult.facts;

    printTurnResult(lastResult, args);
    return true;
  }

  function handleCommand(command) {
    switch (command) {
      case "/exit":
      case "/quit":
        console.log("Ending triage chat.");
        return false;
      case "/help":
        printChatCommands();
        return true;
      case "/reset":
        previousFacts = undefined;
        lastResult = undefined;
        console.log("Memory reset.");
        return true;
      case "/facts":
        printObjectOrEmpty(previousFacts, "No facts remembered yet.");
        return true;
      case "/latest":
        printObjectOrEmpty(lastResult?.latestFacts, "No latest-turn facts yet.");
        return true;
      case "/trace":
        printTrace(lastResult);
        return true;
      case "/decision":
        printObjectOrEmpty(lastResult?.decision, "No decision yet.");
        return true;
      case "/json":
        printObjectOrEmpty(lastResult, "No result yet.");
        return true;
      default:
        console.log(`Unknown command: ${command}`);
        printChatCommands();
        return true;
    }
  }
}

function parseArgs(argv) {
  const parsed = {
    help: false,
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    quiet: false,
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

    if (arg === "--quiet") {
      parsed.quiet = true;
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

    throw new Error(`Unknown option: ${arg}`);
  }

  return parsed;
}

function printIntro(args) {
  console.log("Returns triage chat");
  console.log("-------------------");
  console.log(args.useLLM ? `Mode: LLM (${args.model})` : "Mode: offline fallback");

  if (args.today) {
    console.log(`Today: ${args.today}`);
  }

  console.log("Commands: /facts, /latest, /trace, /decision, /json, /reset, /exit");
  console.log("");
}

function printTurnResult(result, args) {
  console.log("");
  console.log(`Agent: ${result.response.message}`);

  if (args.quiet) {
    console.log("");
    return;
  }

  console.log("");
  console.log(`Facts: ${formatFacts(result.facts)}`);
  console.log(`Missing: ${formatMissingInfo(result.missingInfo)}`);

  if (result.decision) {
    console.log(`Decision: ${formatDecision(result.decision)}`);
  }

  console.log(`Trace: ${result.trace.map((step) => step.node).join(" -> ")}`);
  console.log("");
}

function formatFacts(facts) {
  return [
    `product=${facts.productCategory}`,
    `channel=${facts.purchaseChannel}`,
    `reason=${facts.returnReason}`,
    facts.paymentMethod ? `payment=${facts.paymentMethod}` : undefined,
    facts.purchaseDate ? `date=${facts.purchaseDate}` : undefined,
    facts.purchaseDateIssue ? `dateIssue=${facts.purchaseDateIssue}` : undefined,
    facts.hasExtendedWarranty ? "extendedWarranty=true" : undefined,
    facts.isVulnerableCustomer ? "vulnerable=true" : undefined,
    facts.isPromotionalPeriod ? "promo=true" : undefined,
  ]
    .filter(Boolean)
    .join(", ");
}

function formatMissingInfo(missingInfo) {
  return missingInfo.canProceed
    ? "none"
    : missingInfo.missingFields.join(", ");
}

function formatDecision(decision) {
  return [
    `eligible=${decision.eligible}`,
    `entitlement=${decision.entitlement}`,
    `route=${decision.route}`,
  ].join(", ");
}

function printTrace(result) {
  if (!result) {
    console.log("No trace yet.");
    return;
  }

  for (const [index, step] of result.trace.entries()) {
    console.log(`${index + 1}. ${step.node} - ${step.summary}`);
  }
}

function printObjectOrEmpty(value, emptyMessage) {
  if (!value) {
    console.log(emptyMessage);
    return;
  }

  console.log(JSON.stringify(value, null, 2));
}

function printHelp() {
  console.log(`
Start an interactive multi-turn returns triage chat.

Usage:
  npm.cmd run triage:chat
  npm.cmd run triage:chat -- --offline --today 2026-06-28

Options:
  --offline          Use deterministic fallback extraction and response generation.
  --today YYYY-MM-DD Set the current date used for relative purchase dates.
  --model MODEL      Override OPENAI_MODEL for live LLM calls.
  --quiet            Print only customer-facing responses.
  --help             Show this help.

Chat commands:
  /facts      Show remembered merged facts.
  /latest     Show facts extracted from the latest turn only.
  /trace      Show the last graph trace.
  /decision   Show the last policy decision.
  /json       Show the full last graph result.
  /reset      Clear remembered facts.
  /exit       End the chat.
`.trim());
}

function printChatCommands() {
  console.log(
    "Commands: /facts, /latest, /trace, /decision, /json, /reset, /exit",
  );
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
