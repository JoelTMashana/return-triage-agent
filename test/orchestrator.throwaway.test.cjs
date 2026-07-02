/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const appRoot = path.resolve(__dirname, "..");
const originalResolveFilename = Module._resolveFilename;

Module._resolveFilename = function resolveFilename(request, parent, isMain, options) {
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
  const source = require("node:fs").readFileSync(filename, "utf8");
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

const { runReturnTriageGraph } = require("../lib/agent/orchestrator.ts");

const today = "2026-06-28";
const extraction = { useLLM: false };
const response = { useLLM: false };

test("eligible online change-of-mind return asks the customer to choose a route", async () => {
  const result = await runReturnTriageGraph(
    "Changed my mind about the laptop I ordered online eight days ago",
    { today, extraction, response },
  );

  assert.equal(result.response.status, "needs_route_choice");
  assert.equal(result.missingInfo.canProceed, true);
  assert.equal(result.decision.eligible, true);
  assert.equal(result.decision.entitlement, "full_refund");
  assert.equal(result.decision.route, "postal");
  assert.equal(result.routeInstructions, undefined);
  assert.equal(result.routeChoice.requiresChoice, true);
  assert.deepEqual(result.routeChoice.options.map((option) => option.route), [
    "postal",
    "store",
  ]);
  assert.equal(result.entitlementInstructions.entitlement, "full_refund");
  assert.deepEqual(
    result.trace.map((step) => step.node),
    [
      "receive_input",
      "extract_facts",
      "check_missing_info",
      "evaluate_policy",
      "get_entitlement_instructions",
      "get_route_options",
      "generate_route_choice_response",
    ],
  );
});

test("missing purchase date branches to clarification response", async () => {
  const result = await runReturnTriageGraph(
    "I bought a laptop online and changed my mind",
    { today, extraction, response },
  );

  assert.equal(result.response.status, "needs_more_info");
  assert.equal(result.decision, undefined);
  assert.deepEqual(result.missingInfo.missingFields, ["purchase_date"]);
  assert.match(result.response.message, /when you bought the item/);
  assert.deepEqual(
    result.trace.map((step) => step.node),
    [
      "receive_input",
      "extract_facts",
      "check_missing_info",
      "generate_clarification_response",
    ],
  );
});

test("previous facts let a later turn reach route choice", async () => {
  const result = await runReturnTriageGraph(
    "I ordered it online eight days ago and changed my mind",
    {
      today,
      extraction,
      response,
      previousFacts: {
        productCategory: "laptop",
        purchaseChannel: "unknown",
        returnReason: "unknown",
      },
    },
  );

  assert.equal(result.latestFacts.productCategory, "unknown");
  assert.equal(result.facts.productCategory, "laptop");
  assert.equal(result.facts.purchaseChannel, "online");
  assert.equal(result.facts.returnReason, "change_of_mind");
  assert.equal(result.facts.purchaseDate, "2026-06-20");
  assert.equal(result.decision.eligible, true);
  assert.equal(result.response.status, "needs_route_choice");
  assert.deepEqual(
    result.trace.map((step) => step.node),
    [
      "receive_input",
      "extract_facts",
      "merge_facts",
      "check_missing_info",
      "evaluate_policy",
      "get_entitlement_instructions",
      "get_route_options",
      "generate_route_choice_response",
    ],
  );
});

test("previous facts plus later route choice complete final instructions", async () => {
  const result = await runReturnTriageGraph(
    "I want to return it by post",
    {
      today,
      extraction,
      response,
      previousFacts: {
        productCategory: "laptop",
        purchaseChannel: "online",
        returnReason: "change_of_mind",
        purchaseDate: "2026-06-20",
      },
    },
  );

  assert.equal(result.response.status, "decided");
  assert.equal(result.latestFacts.preferredRoute, "postal");
  assert.equal(result.facts.preferredRoute, "postal");
  assert.equal(result.decision.route, "postal");
  assert.equal(result.routeChoice.requiresChoice, false);
  assert.equal(result.routeChoice.selectedRoute, "postal");
  assert.equal(result.routeInstructions.route, "postal");
  assert.match(result.response.message, /Return by post/);
  assert.deepEqual(
    result.trace.map((step) => step.node),
    [
      "receive_input",
      "extract_facts",
      "merge_facts",
      "check_missing_info",
      "evaluate_policy",
      "get_entitlement_instructions",
      "get_route_options",
      "get_route_instructions",
      "generate_final_response",
    ],
  );
});

test("in-store purchase without payment method asks for payment method", async () => {
  const result = await runReturnTriageGraph(
    "I bought a mobile phone in store 5 days ago and changed my mind",
    { today, extraction, response },
  );

  assert.equal(result.response.status, "needs_more_info");
  assert.deepEqual(result.missingInfo.missingFields, ["payment_method"]);
  assert.match(result.response.message, /how you paid/);
});

test("future purchase date branches to clarification after policy evaluation", async () => {
  const result = await runReturnTriageGraph(
    "I bought a TV online tomorrow and it is faulty",
    { today, extraction, response },
  );

  assert.equal(result.response.status, "needs_more_info");
  assert.equal(result.decision.eligible, false);
  assert.equal(result.decision.route, "needs_more_info");
  assert.equal(result.routeInstructions, undefined);
  assert.deepEqual(result.missingInfo.missingFields, ["purchase_date"]);
  assert.match(result.response.message, /future/);
  assert.deepEqual(
    result.trace.map((step) => step.node),
    [
      "receive_input",
      "extract_facts",
      "check_missing_info",
      "evaluate_policy",
      "generate_clarification_response",
    ],
  );
});

test("invalid explicit purchase date asks for corrected date", async () => {
  const result = await runReturnTriageGraph(
    "I bought a toaster online on 31/02/2026 and changed my mind",
    { today, extraction, response },
  );

  assert.equal(result.response.status, "needs_more_info");
  assert.equal(result.facts.purchaseDate, undefined);
  assert.equal(result.facts.purchaseDateIssue, "invalid_date");
  assert.equal(result.decision, undefined);
  assert.deepEqual(result.missingInfo.missingFields, ["purchase_date"]);
  assert.match(result.response.message, /does not look valid/);
  assert.deepEqual(
    result.trace.map((step) => step.node),
    [
      "receive_input",
      "extract_facts",
      "check_missing_info",
      "generate_clarification_response",
    ],
  );
});

test("store BNPL outside 10-day window returns not eligible", async () => {
  const result = await runReturnTriageGraph(
    "I bought a mobile phone in store with Klarna 12 days ago and changed my mind",
    { today, extraction, response },
  );

  assert.equal(result.response.status, "decided");
  assert.equal(result.decision.eligible, false);
  assert.equal(result.decision.entitlement, "not_eligible");
  assert.equal(result.decision.route, "not_applicable");
  assert.equal(result.routeInstructions, undefined);
  assert.match(result.response.message, /does not appear to be eligible/);
  assert.doesNotMatch(result.response.message, /Package the item securely/);
  assert.deepEqual(
    result.trace.map((step) => step.node),
    [
      "receive_input",
      "extract_facts",
      "check_missing_info",
      "evaluate_policy",
      "get_entitlement_instructions",
      "generate_final_response",
    ],
  );
});

test("vulnerable customer with a TV can route to collection", async () => {
  const result = await runReturnTriageGraph(
    "I bought a TV online 3 days ago and it is faulty. I use a wheelchair.",
    { today, extraction, response },
  );

  assert.equal(result.response.status, "decided");
  assert.equal(result.decision.eligible, true);
  assert.equal(result.decision.route, "collection");
  assert.equal(result.routeInstructions.route, "collection");
  assert.match(result.response.message, /Arrange collection/);
});

test("faulty washing machine can route to engineer call-out", async () => {
  const result = await runReturnTriageGraph(
    "I bought a washing machine online 4 days ago and it is leaking",
    { today, extraction, response },
  );

  assert.equal(result.response.status, "decided");
  assert.equal(result.decision.eligible, true);
  assert.equal(result.decision.route, "engineer_callout");
  assert.equal(result.routeInstructions.route, "engineer_callout");
  assert.match(result.response.message, /Book an engineer call-out/);
});
