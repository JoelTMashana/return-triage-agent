// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Orchestrate the graph-shaped returns triage workflow from customer input to response.
// Role in the brief: This file should demonstrate agentic behaviour by coordinating fact
// extraction, missing-information checks, policy tools, route instructions, entitlement
// instructions, branching decisions, and the final customer-facing triage response.

import {
  extractReturnFacts,
  type ExtractFactsOptions,
} from "@/lib/agent/extractFacts";
import {
  generateTriageResponse,
  type GenerateResponseOptions,
} from "@/lib/agent/generateResponse";
import { mergeExtractedReturnFacts } from "@/lib/agent/mergeFacts";
import {
  checkReturnMissingInfoTool,
  evaluateReturnPolicyTool,
  getEntitlementInstructionsTool,
  getReturnRouteOptionsTool,
  getReturnRouteInstructionsTool,
  type EntitlementInstructions,
  type RouteInstructions,
} from "@/lib/tools/returnTools";
import type {
  ExtractedReturnFacts,
  MissingInfoCheck,
  MissingInfoField,
  PolicyDecision,
  ReturnRequest,
  ReturnRouteChoice,
  TriageResponse,
} from "@/lib/types/returns";

export type ReturnTriageTraceNode =
  | "receive_input"
  | "extract_facts"
  | "merge_facts"
  | "check_missing_info"
  | "generate_clarification_response"
  | "evaluate_policy"
  | "get_route_options"
  | "generate_route_choice_response"
  | "get_route_instructions"
  | "get_entitlement_instructions"
  | "generate_final_response";

export interface ReturnTriageTraceStep {
  node: ReturnTriageTraceNode;
  summary: string;
}

export interface ReturnTriageOrchestratorOptions {
  today?: Date | string;
  extraction?: Omit<ExtractFactsOptions, "today">;
  previousFacts?: ExtractedReturnFacts;
  response?: GenerateResponseOptions;
}

export interface ReturnTriageOrchestratorResult {
  response: TriageResponse;
  facts: ExtractedReturnFacts;
  latestFacts: ExtractedReturnFacts;
  missingInfo: MissingInfoCheck;
  decision?: PolicyDecision;
  routeChoice?: ReturnRouteChoice;
  routeInstructions?: RouteInstructions;
  entitlementInstructions?: EntitlementInstructions;
  trace: ReturnTriageTraceStep[];
}

export async function runReturnTriageGraph(
  request: ReturnRequest | string,
  options: ReturnTriageOrchestratorOptions = {},
): Promise<ReturnTriageOrchestratorResult> {
  const input = getRequestInput(request);
  const today = normalizeToday(options.today);
  const trace: ReturnTriageTraceStep[] = [
    {
      node: "receive_input",
      summary: "Received customer return request.",
    },
  ];

  const latestFacts = await extractReturnFacts(input, {
    ...options.extraction,
    today: today.date,
  });
  trace.push({
    node: "extract_facts",
    summary: buildFactsSummary(latestFacts),
  });

  const facts = mergeExtractedReturnFacts(options.previousFacts, latestFacts);

  if (options.previousFacts) {
    trace.push({
      node: "merge_facts",
      summary: "Merged latest extracted facts with previous conversation facts.",
    });
  }

  const missingInfo = checkReturnMissingInfoTool(facts);
  trace.push({
    node: "check_missing_info",
    summary: missingInfo.canProceed
      ? "All required information is present."
      : `Missing required information: ${formatMissingFields(missingInfo.missingFields)}.`,
  });

  if (!missingInfo.canProceed) {
    const response = await generateTriageResponse(
      {
        input,
        facts,
        missingInfo,
      },
      options.response,
    );

    trace.push({
      node: "generate_clarification_response",
      summary: "Asked the customer for missing details before policy evaluation.",
    });

    return {
      response,
      facts,
      latestFacts,
      missingInfo,
      trace,
    };
  }

  const decision = evaluateReturnPolicyTool({
    facts,
    today: today.isoDate,
  });
  trace.push({
    node: "evaluate_policy",
    summary: `Policy decision: ${decision.eligible ? "eligible" : "not eligible"}, ${decision.entitlement}, ${decision.route}.`,
  });

  if (decision.route === "needs_more_info" || decision.entitlement === "unknown") {
    const policyMissingInfo = buildPolicyMissingInfo(decision);
    const response = await generateTriageResponse(
      {
        input,
        facts,
        missingInfo: policyMissingInfo,
        decision,
      },
      options.response,
    );

    trace.push({
      node: "generate_clarification_response",
      summary:
        "Asked the customer to clarify information flagged during policy evaluation.",
    });

    return {
      response,
      facts,
      latestFacts,
      missingInfo: policyMissingInfo,
      decision,
      trace,
    };
  }

  const entitlementInstructions = getEntitlementInstructionsTool({
    entitlement: decision.entitlement,
  });
  trace.push({
    node: "get_entitlement_instructions",
    summary: `Loaded entitlement instructions for ${entitlementInstructions.entitlement}.`,
  });

  if (!decision.eligible) {
    const response = await generateTriageResponse(
      {
        input,
        facts,
        missingInfo,
        decision,
        entitlementInstructions,
      },
      options.response,
    );

    trace.push({
      node: "generate_final_response",
      summary: "Generated final customer response from policy and tool outputs.",
    });

    return {
      response,
      facts,
      latestFacts,
      missingInfo,
      decision,
      entitlementInstructions,
      trace,
    };
  }

  const routeChoice = getReturnRouteOptionsTool({
    facts,
    decision,
  });
  trace.push({
    node: "get_route_options",
    summary: routeChoice.requiresChoice
      ? `Route choice required from: ${routeChoice.options.map((option) => option.route).join(", ")}.`
      : `Route choice resolved as ${routeChoice.selectedRoute ?? decision.route}.`,
  });

  if (routeChoice.requiresChoice) {
    const response = await generateTriageResponse(
      {
        input,
        facts,
        missingInfo,
        decision,
        routeChoice,
        entitlementInstructions,
      },
      options.response,
    );

    trace.push({
      node: "generate_route_choice_response",
      summary: "Asked the customer to choose a return route before giving route instructions.",
    });

    return {
      response,
      facts,
      latestFacts,
      missingInfo,
      decision,
      routeChoice,
      entitlementInstructions,
      trace,
    };
  }

  const routeInstructions = decision.eligible
    ? getReturnRouteInstructionsTool({
        route: routeChoice.selectedRoute ?? decision.route,
      })
    : undefined;

  if (routeInstructions) {
    trace.push({
      node: "get_route_instructions",
      summary: `Loaded route instructions for ${routeInstructions.route}.`,
    });
  }

  const response = await generateTriageResponse(
    {
      input,
      facts,
      missingInfo,
      decision,
      routeChoice,
      routeInstructions,
      entitlementInstructions,
    },
    options.response,
  );

  trace.push({
    node: "generate_final_response",
    summary: "Generated final customer response from policy and tool outputs.",
  });

  return {
    response,
    facts,
    latestFacts,
    missingInfo,
    decision,
    routeChoice,
    routeInstructions,
    entitlementInstructions,
    trace,
  };
}

export const orchestrateReturnTriage = runReturnTriageGraph;

function getRequestInput(request: ReturnRequest | string) {
  return typeof request === "string" ? request : request.input;
}

function normalizeToday(today: Date | string | undefined) {
  const date = today ? new Date(today) : new Date();

  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid orchestrator today option.");
  }

  const utcDate = startOfUtcDay(date);

  return {
    date: utcDate,
    isoDate: utcDate.toISOString().slice(0, 10),
  };
}

function buildFactsSummary(facts: ExtractedReturnFacts) {
  return `Extracted ${facts.productCategory} return facts with ${facts.purchaseChannel} purchase channel and ${facts.returnReason} return reason.`;
}

function formatMissingFields(fields: MissingInfoField[]) {
  return fields.join(", ");
}

function buildPolicyMissingInfo(decision: PolicyDecision): MissingInfoCheck {
  const reasonText = decision.reasons.join(" ").toLowerCase();
  const missingFields: MissingInfoField[] = [];

  if (reasonText.includes("purchase date")) {
    missingFields.push("purchase_date");
  }

  return {
    canProceed: false,
    missingFields: missingFields.length > 0 ? missingFields : ["purchase_date"],
  };
}

function startOfUtcDay(date: Date) {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}
