// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Expose the Returns Triage Agent through a Next.js API endpoint.
// Role in the brief: This file should satisfy the accessibility requirement by accepting
// customer return text from the frontend, invoking the agent orchestrator, and returning
// the eligibility, next-step, and routing response as JSON.

import { NextResponse } from "next/server";
import { runReturnTriageGraph } from "@/lib/agent/orchestrator";
import type {
  ExtractedReturnFacts,
  PaymentMethod,
  ProductCategory,
  PurchaseChannel,
  PurchaseDateIssue,
  ReturnReason,
  ReturnRoute,
} from "@/lib/types/returns";

export const runtime = "nodejs";

interface ParsedTriageApiBody {
  input: string;
  model?: string;
  previousFacts?: ExtractedReturnFacts;
  today?: string;
}

const productCategories = [
  "standard",
  "software_media",
  "tv",
  "laptop",
  "mobile_phone",
  "washing_machine",
  "unknown",
] satisfies ProductCategory[];

const purchaseChannels = ["online", "store", "unknown"] satisfies PurchaseChannel[];
const paymentMethods = ["card", "cash", "bnpl", "unknown"] satisfies PaymentMethod[];
const returnReasons = [
  "change_of_mind",
  "faulty",
  "damaged_delivery",
  "unknown",
] satisfies ReturnReason[];
const purchaseDateIssues = ["invalid_date"] satisfies PurchaseDateIssue[];
const preferredRoutes = [
  "store",
  "postal",
  "collection",
  "engineer_callout",
  "repair_assessment",
] satisfies ReturnRoute[];

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const parsedBody = parseTriageApiBody(body);

    if (!process.env.OPENAI_API_KEY) {
      return jsonError("OPENAI_API_KEY is required to run triage.", 400);
    }

    const result = await runReturnTriageGraph(parsedBody.input, {
      today: parsedBody.today,
      previousFacts: parsedBody.previousFacts,
      extraction: {
        useLLM: true,
        fallbackOnError: false,
        model: parsedBody.model,
      },
      response: {
        useLLM: true,
        fallbackOnError: false,
        model: parsedBody.model,
      },
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof TriageApiValidationError) {
      return jsonError(error.message, 400);
    }

    return jsonError("The triage request could not be processed.", 500);
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    endpoint: "/api/triage",
    method: "POST",
    requiresOpenAIKey: true,
    model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
  });
}

async function readJsonBody(request: Request) {
  try {
    return await request.json();
  } catch {
    throw new TriageApiValidationError("Request body must be valid JSON.");
  }
}

function parseTriageApiBody(body: unknown): ParsedTriageApiBody {
  if (!isPlainObject(body)) {
    throw new TriageApiValidationError("Request body must be a JSON object.");
  }

  const input = readRequiredString(body.input, "input");
  const model = readOptionalString(body.model, "model");
  const today = readOptionalDateString(body.today);
  const previousFacts = readOptionalPreviousFacts(body.previousFacts);

  return {
    input,
    model,
    previousFacts,
    today,
  };
}

function readRequiredString(value: unknown, field: string) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TriageApiValidationError(`${field} must be a non-empty string.`);
  }

  return value.trim();
}

function readOptionalString(value: unknown, field: string) {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TriageApiValidationError(`${field} must be a non-empty string.`);
  }

  return value.trim();
}

function readOptionalDateString(value: unknown) {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string" || Number.isNaN(new Date(value).getTime())) {
    throw new TriageApiValidationError("today must be a valid date string.");
  }

  return value;
}

function readOptionalPreviousFacts(value: unknown) {
  if (value === undefined) {
    return undefined;
  }

  if (!isPlainObject(value)) {
    throw new TriageApiValidationError("previousFacts must be an object.");
  }

  const facts: ExtractedReturnFacts = {
    productCategory: readEnumValue(
      value.productCategory,
      productCategories,
      "previousFacts.productCategory",
    ),
    purchaseChannel: readEnumValue(
      value.purchaseChannel,
      purchaseChannels,
      "previousFacts.purchaseChannel",
    ),
    returnReason: readEnumValue(
      value.returnReason,
      returnReasons,
      "previousFacts.returnReason",
    ),
  };

  if (value.paymentMethod !== undefined) {
    facts.paymentMethod = readEnumValue(
      value.paymentMethod,
      paymentMethods,
      "previousFacts.paymentMethod",
    );
  }

  if (value.purchaseDate !== undefined) {
    facts.purchaseDate = readOptionalDateString(value.purchaseDate);
  }

  if (value.purchaseDateIssue !== undefined) {
    facts.purchaseDateIssue = readEnumValue(
      value.purchaseDateIssue,
      purchaseDateIssues,
      "previousFacts.purchaseDateIssue",
    );
  }

  if (value.preferredRoute !== undefined) {
    facts.preferredRoute = readEnumValue(
      value.preferredRoute,
      preferredRoutes,
      "previousFacts.preferredRoute",
    );
  }

  if (value.hasExtendedWarranty !== undefined) {
    facts.hasExtendedWarranty = readBoolean(
      value.hasExtendedWarranty,
      "previousFacts.hasExtendedWarranty",
    );
  }

  if (value.isVulnerableCustomer !== undefined) {
    facts.isVulnerableCustomer = readBoolean(
      value.isVulnerableCustomer,
      "previousFacts.isVulnerableCustomer",
    );
  }

  if (value.isPromotionalPeriod !== undefined) {
    facts.isPromotionalPeriod = readBoolean(
      value.isPromotionalPeriod,
      "previousFacts.isPromotionalPeriod",
    );
  }

  return facts;
}

function readEnumValue<const T extends readonly string[]>(
  value: unknown,
  allowedValues: T,
  field: string,
): T[number] {
  if (typeof value !== "string" || !includesValue(allowedValues, value)) {
    throw new TriageApiValidationError(
      `${field} must be one of: ${allowedValues.join(", ")}.`,
    );
  }

  return value;
}

function readBoolean(value: unknown, field: string) {
  if (typeof value !== "boolean") {
    throw new TriageApiValidationError(`${field} must be a boolean.`);
  }

  return value;
}

function includesValue<const T extends readonly string[]>(
  values: T,
  value: unknown,
): value is T[number] {
  return typeof value === "string" && values.includes(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function jsonError(message: string, status: number) {
  return NextResponse.json(
    {
      error: {
        message,
      },
    },
    { status },
  );
}

class TriageApiValidationError extends Error {}
