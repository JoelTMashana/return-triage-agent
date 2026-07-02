// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Provide operational return-routing tools for the prototype.
// Role in the brief: This file should encapsulate actions such as choosing store return,
// postal return, repair assessment, exchange, refund, or engineer call-out options based
// on the policy decision produced by the agent.

import {
  checkMissingInfo,
  evaluateReturnPolicy,
  getAvailableReturnRoutes,
  type PolicyEngineOptions,
} from "@/lib/rules/policyEngine";
import type {
  Entitlement,
  ExtractedReturnFacts,
  MissingInfoCheck,
  PolicyDecision,
  ReturnRouteChoice,
  ReturnRoute,
} from "@/lib/types/returns";

export interface ReturnAgentTool<Input, Output> {
  name: string;
  description: string;
  invoke: (input: Input) => Output;
}

export type ReturnAgentToolDefinition =
  | ReturnAgentTool<ExtractedReturnFacts, MissingInfoCheck>
  | ReturnAgentTool<EvaluateReturnPolicyToolInput, PolicyDecision>
  | ReturnAgentTool<RouteOptionsToolInput, ReturnRouteChoice>
  | ReturnAgentTool<RouteInstructionsToolInput, RouteInstructions>
  | ReturnAgentTool<EntitlementInstructionsToolInput, EntitlementInstructions>;

export interface EvaluateReturnPolicyToolInput {
  facts: ExtractedReturnFacts;
  today?: string;
}

export interface RouteInstructionsToolInput {
  route: ReturnRoute;
}

export interface RouteOptionsToolInput {
  facts: ExtractedReturnFacts;
  decision: PolicyDecision;
}

export interface EntitlementInstructionsToolInput {
  entitlement: Entitlement;
}

export interface RouteInstructions {
  route: ReturnRoute;
  title: string;
  customerAction: string;
  operationalNote: string;
}

export interface EntitlementInstructions {
  entitlement: Entitlement;
  title: string;
  customerMessage: string;
}

export function checkReturnMissingInfoTool(
  facts: ExtractedReturnFacts,
): MissingInfoCheck {
  return checkMissingInfo(facts);
}

export function evaluateReturnPolicyTool(
  input: EvaluateReturnPolicyToolInput,
): PolicyDecision {
  return evaluateReturnPolicy(input.facts, buildPolicyOptions(input.today));
}

export function getReturnRouteInstructionsTool(
  input: RouteInstructionsToolInput,
): RouteInstructions {
  return routeInstructionsByRoute[input.route];
}

export function getReturnRouteOptionsTool(
  input: RouteOptionsToolInput,
): ReturnRouteChoice {
  const { decision, facts } = input;

  if (!decision.eligible) {
    return {
      requiresChoice: false,
      options: [],
      reason: "No return route is available because the return is not eligible.",
    };
  }

  const routes = getCustomerSelectableRoutes(facts, decision);
  const selectedRoute = getSelectedRoute(facts, decision, routes);

  return {
    requiresChoice: !selectedRoute && routes.length > 1,
    options: routes.map((route) => ({
      route,
      title: routeInstructionsByRoute[route].title,
    })),
    selectedRoute,
    reason: selectedRoute
      ? `The selected route is ${routeInstructionsByRoute[selectedRoute].title}.`
      : "More than one return route is available, so the customer should choose how they want to proceed.",
  };
}

export function getEntitlementInstructionsTool(
  input: EntitlementInstructionsToolInput,
): EntitlementInstructions {
  return entitlementInstructionsByEntitlement[input.entitlement];
}

export const returnAgentTools = [
  {
    name: "check_return_missing_info",
    description:
      "Checks whether the extracted return facts contain all required information before policy evaluation.",
    invoke: checkReturnMissingInfoTool,
  },
  {
    name: "evaluate_return_policy",
    description:
      "Applies deterministic Currys MVP return policy rules to complete extracted return facts.",
    invoke: evaluateReturnPolicyTool,
  },
  {
    name: "get_return_route_options",
    description:
      "Checks whether an eligible return has one route or multiple customer-selectable route options.",
    invoke: getReturnRouteOptionsTool,
  },
  {
    name: "get_return_route_instructions",
    description:
      "Explains what the customer should do next for a decided return route.",
    invoke: getReturnRouteInstructionsTool,
  },
  {
    name: "get_entitlement_instructions",
    description:
      "Explains what a decided return entitlement means in customer-facing language.",
    invoke: getEntitlementInstructionsTool,
  },
] satisfies ReturnAgentToolDefinition[];

function buildPolicyOptions(today: string | undefined): PolicyEngineOptions {
  return today ? { today: new Date(today) } : {};
}

function getCustomerSelectableRoutes(
  facts: ExtractedReturnFacts,
  decision: PolicyDecision,
) {
  if (
    facts.hasExtendedWarranty ||
    facts.isVulnerableCustomer ||
    decision.route === "engineer_callout"
  ) {
    return [decision.route];
  }

  const availableRoutes = getAvailableReturnRoutes(facts).filter(isActionableRoute);
  const selectableRoutes = availableRoutes.filter(
    (route) => route !== "collection" || route === decision.route,
  );

  return selectableRoutes.length > 0 ? selectableRoutes : [decision.route];
}

function getSelectedRoute(
  facts: ExtractedReturnFacts,
  decision: PolicyDecision,
  routes: ReturnRoute[],
) {
  if (
    facts.preferredRoute &&
    (routes as readonly ReturnRoute[]).includes(facts.preferredRoute)
  ) {
    return facts.preferredRoute;
  }

  return routes.length === 1 ? decision.route : undefined;
}

function isActionableRoute(route: ReturnRoute) {
  return route !== "needs_more_info" && route !== "not_applicable";
}

const routeInstructionsByRoute = {
  store: {
    route: "store",
    title: "Return in store",
    customerAction:
      "Take the item and proof of purchase to a Currys store so a colleague can process the return.",
    operationalNote:
      "Best when the customer can visit a store and the item is practical to transport.",
  },
  postal: {
    route: "postal",
    title: "Return by post",
    customerAction:
      "Package the item securely and use the postal return instructions provided by Currys.",
    operationalNote:
      "Best for standard items where the customer can package and send the product.",
  },
  collection: {
    route: "collection",
    title: "Arrange collection",
    customerAction:
      "Currys should arrange a collection or assisted return so the customer does not need to visit a store or post the item.",
    operationalNote:
      "Used for vulnerable customers or scenarios where assisted handling is the appropriate exception.",
  },
  engineer_callout: {
    route: "engineer_callout",
    title: "Book an engineer call-out",
    customerAction:
      "Currys should arrange an engineer visit to inspect or handle the item at the customer's address.",
    operationalNote:
      "Best for washing machines or large installed items where return by post or store visit is impractical.",
  },
  repair_assessment: {
    route: "repair_assessment",
    title: "Repair assessment",
    customerAction:
      "The item needs to be assessed so Currys can confirm whether repair, exchange, or refund is appropriate.",
    operationalNote:
      "Used where the product may be faulty or covered by an extended warranty.",
  },
  not_applicable: {
    route: "not_applicable",
    title: "No return route",
    customerAction:
      "Do not provide return route instructions because the return is not eligible.",
    operationalNote:
      "Used as the route value for completed policy decisions where no return can proceed.",
  },
  needs_more_info: {
    route: "needs_more_info",
    title: "Need more information",
    customerAction:
      "Ask the customer for the missing details before giving a return decision.",
    operationalNote:
      "The agent should not make an eligibility or route decision until required facts are present.",
  },
} satisfies Record<ReturnRoute, RouteInstructions>;

const entitlementInstructionsByEntitlement = {
  full_refund: {
    entitlement: "full_refund",
    title: "Full refund",
    customerMessage:
      "You should be eligible for a refund using the original payment method, subject to final checks.",
  },
  exchange_only: {
    entitlement: "exchange_only",
    title: "Exchange only",
    customerMessage: "You should be offered an exchange rather than a refund.",
  },
  repair_assessment: {
    entitlement: "repair_assessment",
    title: "Repair assessment",
    customerMessage:
      "The item needs assessment before Currys confirms the final remedy.",
  },
  not_eligible: {
    entitlement: "not_eligible",
    title: "Not eligible",
    customerMessage: "This return is not eligible under the current policy rules.",
  },
  unknown: {
    entitlement: "unknown",
    title: "Unknown entitlement",
    customerMessage:
      "We cannot confirm the entitlement until the missing or unclear information is resolved.",
  },
} satisfies Record<Entitlement, EntitlementInstructions>;
