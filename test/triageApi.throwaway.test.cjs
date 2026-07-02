/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const appRoot = path.resolve(__dirname, "..");
const originalResolveFilename = Module._resolveFilename;
const originalLoad = Module._load;
const orchestratorCalls = [];
let orchestratorResult = buildMockTriageResult();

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

Module._load = function load(request, parent, isMain) {
  if (request === "@/lib/agent/orchestrator") {
    return {
      runReturnTriageGraph: async (...args) => {
        orchestratorCalls.push(args);
        return orchestratorResult;
      },
    };
  }

  return originalLoad.call(this, request, parent, isMain);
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

const { GET, POST } = require("../app/api/triage/route.ts");

test("GET returns triage API metadata", async () => {
  const response = await GET();
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.endpoint, "/api/triage");
  assert.equal(body.requiresOpenAIKey, true);
});

test("POST runs the triage graph with LLM extraction and response generation", async () => {
  resetMockOrchestrator();
  const previousApiKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";

  const response = await POST(
    jsonRequest({
      input: "I bought a laptop online 8 days ago and changed my mind",
      today: "2026-06-28",
      model: "gpt-test",
    }),
  );
  const body = await response.json();
  process.env.OPENAI_API_KEY = previousApiKey;

  assert.equal(response.status, 200);
  assert.equal(body.response.status, "decided");
  assert.equal(body.decision.eligible, true);
  assert.equal(body.decision.route, "postal");
  assert.equal(body.facts.productCategory, "laptop");
  assert.equal(orchestratorCalls.length, 1);
  assert.equal(orchestratorCalls[0][0], "I bought a laptop online 8 days ago and changed my mind");
  assert.deepEqual(orchestratorCalls[0][1].extraction, {
    useLLM: true,
    fallbackOnError: false,
    model: "gpt-test",
  });
  assert.deepEqual(orchestratorCalls[0][1].response, {
    useLLM: true,
    fallbackOnError: false,
    model: "gpt-test",
  });
});

test("POST can merge previous facts for multi-turn API memory", async () => {
  resetMockOrchestrator();
  const previousApiKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  orchestratorResult = buildMockTriageResult({
    facts: {
      productCategory: "laptop",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
      purchaseDate: "2026-06-18",
    },
    trace: [
      { node: "receive_input", summary: "Received customer return request." },
      {
        node: "merge_facts",
        summary: "Merged latest extracted facts with previous conversation facts.",
      },
    ],
  });

  const response = await POST(jsonRequest({
    input: "I bought it 10 days ago",
    today: "2026-06-28",
    previousFacts: {
      productCategory: "laptop",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
    },
  }));
  const body = await response.json();
  process.env.OPENAI_API_KEY = previousApiKey;

  assert.equal(response.status, 200);
  assert.equal(body.response.status, "decided");
  assert.equal(body.facts.productCategory, "laptop");
  assert.equal(body.facts.purchaseDate, "2026-06-18");
  assert.equal(body.decision.route, "postal");
  assert.ok(body.trace.some((step) => step.node === "merge_facts"));
  assert.deepEqual(orchestratorCalls[0][1].previousFacts, {
    productCategory: "laptop",
    purchaseChannel: "online",
    returnReason: "change_of_mind",
  });
});

test("POST rejects requests when OPENAI_API_KEY is missing", async () => {
  resetMockOrchestrator();
  const previousApiKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;

  const response = await POST(jsonRequest({
    input: "I bought a laptop online 8 days ago and changed my mind",
  }));
  const body = await response.json();
  process.env.OPENAI_API_KEY = previousApiKey;

  assert.equal(response.status, 400);
  assert.match(body.error.message, /OPENAI_API_KEY/);
  assert.equal(orchestratorCalls.length, 0);
});

test("POST rejects missing input", async () => {
  const response = await POST(jsonRequest({
    today: "2026-06-28",
  }));
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.error.message, /input/);
});

test("POST rejects invalid previous facts", async () => {
  const response = await POST(jsonRequest({
    input: "I bought it 10 days ago",
    previousFacts: {
      productCategory: "fridge",
      purchaseChannel: "online",
      returnReason: "change_of_mind",
    },
  }));
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.error.message, /previousFacts\.productCategory/);
});

test("POST rejects invalid JSON", async () => {
  const response = await POST(new Request("http://localhost/api/triage", {
    method: "POST",
    body: "{",
  }));
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.error.message, /valid JSON/);
});

function jsonRequest(body) {
  return new Request("http://localhost/api/triage", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function resetMockOrchestrator() {
  orchestratorCalls.length = 0;
  orchestratorResult = buildMockTriageResult();
}

function buildMockTriageResult(overrides = {}) {
  const facts = overrides.facts ?? {
    productCategory: "laptop",
    purchaseChannel: "online",
    returnReason: "change_of_mind",
    purchaseDate: "2026-06-20",
  };
  const decision = overrides.decision ?? {
    eligible: true,
    entitlement: "full_refund",
    route: "postal",
    reasons: ["laptop bought via online has a 21-day return window for this scenario."],
  };

  return {
    response: {
      status: "decided",
      message: "Your return appears to be eligible under the current returns policy.",
      decision,
    },
    facts,
    latestFacts: facts,
    missingInfo: {
      canProceed: true,
      missingFields: [],
    },
    decision,
    routeInstructions: {
      route: "postal",
      title: "Return by post",
      customerAction:
        "Package the item securely and use the postal return instructions provided by Currys.",
      operationalNote:
        "Best for standard items where the customer can package and send the product.",
    },
    entitlementInstructions: {
      entitlement: "full_refund",
      title: "Full refund",
      customerMessage:
        "You should be eligible for a refund using the original payment method, subject to final checks.",
    },
    trace: overrides.trace ?? [
      { node: "receive_input", summary: "Received customer return request." },
    ],
  };
}
