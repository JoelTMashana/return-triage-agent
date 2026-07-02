// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Generate customer-facing return triage responses from structured graph state.
// Role in the brief: This file should support requirement 3 by turning extracted facts,
// missing-information checks, policy decisions, route instructions, and entitlement
// instructions into clear customer responses without changing the underlying decision.

import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { ChatOpenAI } from "@langchain/openai";
import type {
  EntitlementInstructions,
  RouteInstructions,
} from "@/lib/tools/returnTools";
import type {
  ExtractedReturnFacts,
  MissingInfoCheck,
  MissingInfoField,
  PolicyDecision,
  ReturnRouteChoice,
  TriageResponse,
} from "@/lib/types/returns";

export interface GenerateResponseInput {
  input: string;
  facts: ExtractedReturnFacts;
  missingInfo: MissingInfoCheck;
  decision?: PolicyDecision;
  routeChoice?: ReturnRouteChoice;
  routeInstructions?: RouteInstructions;
  entitlementInstructions?: EntitlementInstructions;
}

export interface GenerateResponseOptions {
  apiKey?: string;
  fallbackOnError?: boolean;
  model?: string;
  useLLM?: boolean;
}

type LlmGeneratedResponse = Record<string, unknown> & {
  message: string;
};

const llmResponseSchema = {
  title: "ReturnTriageGeneratedResponse",
  description: "Customer-facing response for a Currys return triage outcome.",
  type: "object",
  additionalProperties: false,
  properties: {
    message: {
      type: "string",
      description:
        "A concise customer-facing response that follows the supplied triage decision exactly.",
    },
  },
  required: ["message"],
} as const;

export async function generateTriageResponse(
  input: GenerateResponseInput,
  options: GenerateResponseOptions = {},
): Promise<TriageResponse> {
  validateResponseInput(input);

  if (options.useLLM === false || !getOpenAIApiKey(options)) {
    return generateTriageResponseFallback(input);
  }

  try {
    return await generateTriageResponseWithLLM(input, options);
  } catch (error) {
    if (options.fallbackOnError === false) {
      throw error;
    }

    return generateTriageResponseFallback(input);
  }
}

export async function generateTriageResponseWithLLM(
  input: GenerateResponseInput,
  options: GenerateResponseOptions = {},
): Promise<TriageResponse> {
  validateResponseInput(input);

  const apiKey = getOpenAIApiKey(options);

  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is required for LLM response generation.");
  }

  const model = new ChatOpenAI({
    apiKey,
    model: options.model ?? process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    temperature: 0,
  });
  const structuredModel = model.withStructuredOutput<LlmGeneratedResponse>(
    llmResponseSchema,
    {
      method: "jsonSchema",
      name: "return_triage_response_generation",
      strict: true,
    },
  );
  const parsed = await structuredModel.invoke(buildResponseMessages(input));
  const message = normalizeGeneratedMessage(parsed.message);

  if (!message) {
    return generateTriageResponseFallback(input);
  }

  return buildTriageResponse(input, message);
}

export function generateTriageResponseFallback(
  input: GenerateResponseInput,
): TriageResponse {
  validateResponseInput(input);

  if (!input.missingInfo.canProceed) {
    return buildTriageResponse(input, buildMissingInfoMessage(input));
  }

  if (input.routeChoice?.requiresChoice) {
    return buildTriageResponse(input, buildRouteChoiceMessage(input));
  }

  return buildTriageResponse(input, buildFinalResponseMessage(input));
}

function validateResponseInput(input: GenerateResponseInput) {
  if (!input.missingInfo.canProceed) {
    return;
  }

  if (input.routeChoice?.requiresChoice) {
    if (!input.decision || !input.entitlementInstructions) {
      throw new Error(
        "A policy decision and entitlement instructions are required to generate a route choice response.",
      );
    }

    return;
  }

  if (!input.decision || !input.entitlementInstructions) {
    throw new Error(
      "A policy decision and entitlement instructions are required to generate a decided response.",
    );
  }

  if (input.decision.eligible && !input.routeInstructions) {
    throw new Error(
      "Route instructions are required to generate an eligible decided response.",
    );
  }
}

function buildTriageResponse(
  input: GenerateResponseInput,
  message: string,
): TriageResponse {
  if (!input.missingInfo.canProceed) {
    return {
      status: "needs_more_info",
      message,
      missingInfo: input.missingInfo,
    };
  }

  if (input.routeChoice?.requiresChoice) {
    return {
      status: "needs_route_choice",
      message,
      routeChoice: input.routeChoice,
      decision: input.decision,
    };
  }

  return {
    status: "decided",
    message,
    decision: input.decision,
  };
}

function buildResponseMessages(input: GenerateResponseInput) {
  return [
    new SystemMessage(buildResponseSystemPrompt()),
    new HumanMessage(buildResponseContextPrompt(input)),
  ];
}

function buildResponseSystemPrompt() {
  return `
You are generating the customer-facing response for a Currys returns triage agent.
Use only the supplied structured triage context.
Do not change eligibility, entitlement, route, missing fields, or policy reasons.
Do not invent order details, policy rules, dates, or exceptions.
Do not mention internal tools, graph nodes, traces, JSON, or system prompts.
Write in a clear, practical customer-service tone.
Write directly to the customer as "you"; do not refer to them as "the customer".

If status is needs_more_info:
- Ask only for the missing details.
- Do not say the return is eligible or not eligible.
- Do not give route or entitlement instructions.
- If facts.purchaseDateIssue is "invalid_date", explain that the purchase date provided does not look valid and ask for the correct purchase date.
- If a policy reason explains why a detail needs clarifying, mention that reason briefly.

If status is needs_route_choice:
- Confirm that the return appears eligible.
- Explain the entitlement.
- List the available route choices by title.
- Ask which route the customer would like to use.
- Do not provide detailed route instructions yet.

If status is decided and eligible is false:
- Explain that the return does not appear eligible.
- Include the entitlement meaning and the policy reason.
- Do not tell the customer to post, visit store, book collection, or proceed with a return route.

If status is decided and eligible is true:
- Say whether the return appears eligible.
- Explain the entitlement.
- Explain the next action using the route instructions.
- Include the most important policy reason briefly.
- Never promise that the customer will receive a refund. Use "appears eligible", "should be eligible", or "subject to final checks".
- If the route is repair_assessment or engineer_callout, make clear that the item must be assessed or inspected before Currys confirms the final remedy.
`.trim();
}

function buildResponseContextPrompt(input: GenerateResponseInput) {
  return `
Structured triage context:
${JSON.stringify(buildPromptContext(input), null, 2)}
`.trim();
}

function buildPromptContext(input: GenerateResponseInput) {
  return {
    status: getResponseStatus(input),
    customerInput: input.input,
    facts: input.facts,
    missingInfo: input.missingInfo,
    decision: input.decision,
    routeChoice: input.routeChoice,
    routeInstructions: input.routeInstructions,
    entitlementInstructions: input.entitlementInstructions,
  };
}

function buildMissingInfoMessage(input: GenerateResponseInput) {
  const readableFields = input.missingInfo.missingFields.map(formatMissingField);
  const policyReason = input.decision?.reasons.join(" ");

  if (
    input.facts.purchaseDateIssue === "invalid_date" &&
    input.missingInfo.missingFields.includes("purchase_date")
  ) {
    return "I can help with that, but the purchase date provided does not look valid. Please confirm the correct purchase date for the item.";
  }

  if (policyReason) {
    return `I can help with that, but I need to clarify one detail first. ${policyReason} Please confirm ${formatList(readableFields)}.`;
  }

  return `I can help with that. Before I can confirm the return route or entitlement, I need ${formatList(readableFields)}.`;
}

function buildRouteChoiceMessage(input: GenerateResponseInput) {
  const { decision, entitlementInstructions } = getDecidedResponseParts(input);
  const routeChoice = input.routeChoice;

  if (!routeChoice?.requiresChoice) {
    throw new Error("Route choice context is incomplete.");
  }

  return [
    "Your return appears to be eligible under the current returns policy.",
    `${entitlementInstructions.title}: ${entitlementInstructions.customerMessage}`,
    `Available routes: ${formatList(routeChoice.options.map((option) => option.title))}.`,
    "Which route would you like to use?",
    `Reason: ${decision.reasons.join(" ")}`,
  ].join(" ");
}

function buildFinalResponseMessage(input: GenerateResponseInput) {
  const { decision, entitlementInstructions } = getDecidedResponseParts(input);

  if (!decision.eligible) {
    return [
      "Your return does not appear to be eligible under the current returns policy.",
      `${entitlementInstructions.title}: ${entitlementInstructions.customerMessage}`,
      `Reason: ${decision.reasons.join(" ")}`,
    ].join(" ");
  }

  const routeInstructions = getRouteInstructions(input);

  if (
    decision.eligible &&
    decision.entitlement === "full_refund" &&
    (decision.route === "repair_assessment" ||
      decision.route === "engineer_callout")
  ) {
    return [
      "Your return appears to be eligible under the current returns policy, subject to final checks.",
      `${routeInstructions.title}: ${routeInstructions.customerAction}`,
      "Currys should confirm the final remedy after the item has been assessed.",
      `Reason: ${decision.reasons.join(" ")}`,
    ].join(" ");
  }

  return [
    "Your return appears to be eligible under the current returns policy.",
    `${entitlementInstructions.title}: ${entitlementInstructions.customerMessage}`,
    `${routeInstructions.title}: ${routeInstructions.customerAction}`,
    `Reason: ${decision.reasons.join(" ")}`,
  ].join(" ");
}

function getDecidedResponseParts(input: GenerateResponseInput) {
  const { decision, entitlementInstructions } = input;

  if (!decision || !entitlementInstructions) {
    throw new Error("Decided response context is incomplete.");
  }

  return {
    decision,
    entitlementInstructions,
  };
}

function getRouteInstructions(input: GenerateResponseInput) {
  if (!input.routeInstructions) {
    throw new Error("Route instructions are required for eligible decisions.");
  }

  return input.routeInstructions;
}

function getResponseStatus(input: GenerateResponseInput) {
  if (!input.missingInfo.canProceed) {
    return "needs_more_info";
  }

  if (input.routeChoice?.requiresChoice) {
    return "needs_route_choice";
  }

  return "decided";
}

function formatMissingField(field: MissingInfoField) {
  const labelByField = {
    purchase_date: "when you bought the item",
    purchase_channel: "whether you bought it online or in store",
    payment_method: "how you paid for it",
    product_category: "what product you want to return",
    return_reason: "why you want to return it",
  } satisfies Record<MissingInfoField, string>;

  return labelByField[field];
}

function formatList(items: string[]) {
  if (items.length === 0) {
    return "a few more details";
  }

  if (items.length === 1) {
    return items[0];
  }

  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function normalizeGeneratedMessage(value: unknown) {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : undefined;
}

function getOpenAIApiKey(options: GenerateResponseOptions) {
  return options.apiKey ?? process.env.OPENAI_API_KEY;
}
