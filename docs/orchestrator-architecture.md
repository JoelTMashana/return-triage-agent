# Returns Triage Orchestrator Architecture

## Purpose

The orchestrator is the control layer for the Returns Triage Agent. Its job is to move a customer return request through a graph of explicit decision steps:

```text
input -> extract facts -> check missing info -> call policy tools -> decide route -> generate response
```

This keeps the prototype aligned with the brief because the system is not a single LLM call. It extracts information, checks whether it can safely proceed, calls tools, branches based on state, and only then produces a customer-facing response.

## Chosen Pattern

We are using a lightweight graph / state-machine orchestrator.

In this context, a graph means:

- Nodes are named steps in the triage workflow.
- Edges are the rules that decide which step runs next.
- State is passed between nodes as facts, missing-info checks, policy decisions, route instructions, entitlement instructions, response text, and trace entries.

We do not need a graph library for the MVP. The graph can be implemented as ordinary TypeScript functions with explicit branching.

## High-Level Graph

```text
[receive_input]
      |
      v
[extract_facts]
      |
      v
[check_missing_info]
      |
      +-- missing info --> [generate_clarification_response]
      |
      +-- complete info -> [evaluate_policy]
                              |
                              +-- eligible --> [get_route_instructions]
                              |                    |
                              |                    v
                              |             [get_entitlement_instructions]
                              |                    |
                              |                    v
                              |             [generate_final_response]
                              |
                              +-- not eligible --> [get_entitlement_instructions]
                                                       |
                                                       v
                                                [generate_final_response]
```

The main branch is `check_missing_info`.

If required information is missing, the orchestrator must not make an eligibility, entitlement, or route decision. It should ask the customer for the missing details.

If the required information is present, the orchestrator can safely call the policy tools and generate a decision.
If the completed policy decision is not eligible, the route is `not_applicable` and the graph skips route instructions.

## Node Responsibilities

### receive_input

Accepts the customer's natural-language return request.

Input example:

```text
I bought a Samsung TV three weeks ago but it's got dead pixels.
```

This node should not interpret policy. It only receives and normalizes the request shape.

### extract_facts

Calls the fact extraction layer.

Expected implementation:

```ts
extractReturnFacts(input)
```

This may use the LLM-backed extractor or the deterministic fallback depending on runtime options.

The extractor should identify facts such as:

- `productCategory`
- `purchaseChannel`
- `returnReason`
- `paymentMethod`
- `purchaseDate`
- `hasExtendedWarranty`
- `isVulnerableCustomer`
- `isPromotionalPeriod`

The extractor should not decide eligibility, entitlement, route, or next steps.

### check_missing_info

Calls the missing-info tool.

Expected implementation:

```ts
checkReturnMissingInfoTool(facts)
```

This checks whether the extracted facts contain all information needed for safe policy evaluation.

Current rule:

- `purchase_date` is always required.
- `purchase_channel` is always required.
- `product_category` is always required.
- `return_reason` is always required.
- `payment_method` is required only for in-store purchases.

### generate_clarification_response

Runs only when `check_missing_info` returns `canProceed: false`.

The response should ask for the missing information and avoid making a return decision.

Example:

```text
I can help with that. Before I can confirm the return route, I need to know when you bought the laptop and whether it was bought online or in store.
```

This node may use an LLM later for wording, but the missing fields themselves must come from the deterministic missing-info check.

### evaluate_policy

Runs only when the missing-info check allows the graph to proceed.

Expected implementation:

```ts
evaluateReturnPolicyTool({ facts, today })
```

This applies deterministic return policy rules and produces:

- `eligible`
- `entitlement`
- `route`
- `reasons`

The LLM should not independently decide these values.

### get_route_instructions

Calls the route instruction tool using the route chosen by an eligible policy decision.

Expected implementation:

```ts
getReturnRouteInstructionsTool({ route: decision.route })
```

This converts a route such as `postal`, `store`, `collection`, `engineer_callout`, or `repair_assessment` into operational guidance.
The graph skips this node when `decision.eligible` is false because no return route should be offered.

### get_entitlement_instructions

Calls the entitlement instruction tool using the entitlement chosen by the policy decision.

Expected implementation:

```ts
getEntitlementInstructionsTool({ entitlement: decision.entitlement })
```

This converts an entitlement such as `full_refund`, `exchange_only`, `repair_assessment`, or `not_eligible` into customer-facing meaning.

### generate_final_response

Combines the policy decision, entitlement instructions, any eligible route instructions, and policy reasons into the final response.

This node may use an LLM later for tone and formatting, but the factual decision must come from the tool outputs.

## Proposed Orchestrator State

The orchestrator should maintain a state object as it moves through the graph.

Suggested shape:

```ts
interface ReturnTriageOrchestratorState {
  input: string;
  today?: string;
  facts?: ExtractedReturnFacts;
  missingInfo?: MissingInfoCheck;
  decision?: PolicyDecision;
  routeInstructions?: RouteInstructions;
  entitlementInstructions?: EntitlementInstructions;
  response?: TriageResponse;
  trace: ReturnTriageTraceStep[];
}
```

Suggested trace step shape:

```ts
interface ReturnTriageTraceStep {
  node:
    | "receive_input"
    | "extract_facts"
    | "check_missing_info"
    | "generate_clarification_response"
    | "evaluate_policy"
    | "get_route_instructions"
    | "get_entitlement_instructions"
    | "generate_final_response";
  summary: string;
}
```

The trace is useful for demos because it shows the agent's intermediate work.

## Expected Orchestrator Output

The public orchestrator should return a response plus internal trace data.

Suggested shape:

```ts
interface ReturnTriageOrchestratorResult {
  response: TriageResponse;
  facts: ExtractedReturnFacts;
  missingInfo: MissingInfoCheck;
  decision?: PolicyDecision;
  routeInstructions?: RouteInstructions;
  entitlementInstructions?: EntitlementInstructions;
  trace: ReturnTriageTraceStep[];
}
```

For missing-info cases:

```ts
{
  response: {
    status: "needs_more_info",
    message: "...",
    missingInfo: {
      canProceed: false,
      missingFields: ["purchase_date", "purchase_channel"]
    }
  },
  trace: [
    { node: "receive_input", summary: "Received customer return request." },
    { node: "extract_facts", summary: "Extracted known return facts." },
    { node: "check_missing_info", summary: "Required information is missing." },
    { node: "generate_clarification_response", summary: "Asked customer for missing details." }
  ]
}
```

For complete cases:

```ts
{
  response: {
    status: "decided",
    message: "...",
    decision: {
      eligible: true,
      entitlement: "full_refund",
      route: "postal",
      reasons: ["..."]
    }
  },
  trace: [
    { node: "receive_input", summary: "Received customer return request." },
    { node: "extract_facts", summary: "Extracted known return facts." },
    { node: "check_missing_info", summary: "All required information is present." },
    { node: "evaluate_policy", summary: "Applied deterministic returns policy." },
    { node: "get_route_instructions", summary: "Loaded customer route instructions." },
    { node: "get_entitlement_instructions", summary: "Loaded entitlement explanation." },
    { node: "generate_final_response", summary: "Generated final customer response." }
  ]
}
```

## LLM Boundary

The LLM can be used for:

- Extracting structured facts from natural language.
- Later, phrasing a customer-friendly response.

The LLM should not be trusted to decide:

- Whether the return is eligible.
- Which entitlement applies.
- Which route applies.
- Whether missing information can be ignored.

Those decisions belong to deterministic tools and policy code.

## Tool Boundary

The orchestrator should call the existing return tools rather than reaching directly into policy internals where possible:

- `checkReturnMissingInfoTool`
- `evaluateReturnPolicyTool`
- `getReturnRouteInstructionsTool`
- `getEntitlementInstructionsTool`

This makes the architecture easier to explain as an agentic system because the orchestrator visibly uses tools.

## Error Handling

For the MVP:

- If LLM extraction fails and fallback is enabled, use deterministic fallback extraction.
- If LLM extraction fails and fallback is disabled, surface the error for tests.
- If policy evaluation receives incomplete facts, route to `needs_more_info`.
- If policy evaluation determines the return is not eligible, set the route to `not_applicable` and do not load route instructions.
- If an unexpected route or entitlement is encountered, fail loudly in development rather than inventing customer guidance.

## Testing Strategy

The orchestrator should be tested separately from the extractor and policy engine.

Initial throwaway tests should cover:

- Complete online change-of-mind return reaches `decided`.
- Missing purchase date reaches `needs_more_info`.
- In-store purchase without payment method asks for payment method.
- Store BNPL outside the 10-day window returns `not_eligible`.
- Vulnerable customer with a TV can route to `collection`.
- Faulty washing machine can route to `engineer_callout`.

For fast tests, force deterministic extraction with `useLLM: false` or inject facts directly.

For live tests, use the LLM extractor separately and keep those tests opt-in.

## Implementation Notes

The first implementation can live in:

```text
lib/agent/orchestrator.ts
```

The API route can later call the orchestrator from:

```text
app/api/triage/route.ts
```

The UI can later call the API route from:

```text
app/page.tsx
```

This keeps the bottom-up build order intact:

```text
types -> policy config -> policy engine -> tools -> fact extraction -> orchestrator -> API route -> UI
```
