// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Extract structured return facts from a customer's natural-language request.
// Role in the brief: This file should support requirement 1 and 2 by identifying details
// such as product type, purchase channel, timing, fault/change-of-mind reason, damage state,
// warranties, vulnerability signals, and which required fields are still missing before
// triage can safely proceed.


import { ChatOpenAI } from "@langchain/openai";
import type {
  ExtractedReturnFacts,
  PaymentMethod,
  ProductCategory,
  PurchaseDateIssue,
  PurchaseChannel,
  ReturnReason,
  ReturnRoute,
  ReturnRequest,
} from "@/lib/types/returns";

export interface ExtractFactsOptions {
  today?: Date;
  apiKey?: string;
  fallbackOnError?: boolean;
  model?: string;
  useLLM?: boolean;
}

type LlmExtractedReturnFacts = Record<string, unknown> & {
  productCategory: ProductCategory;
  purchaseChannel: PurchaseChannel;
  returnReason: ReturnReason;
  paymentMethod: PaymentMethod;
  preferredRoute: ReturnRoute | null;
  purchaseDate: string | null;
  hasExtendedWarranty: boolean;
  isVulnerableCustomer: boolean;
  isPromotionalPeriod: boolean;
};

const productCategories = [
  "standard",
  "software_media",
  "tv",
  "laptop",
  "mobile_phone",
  "washing_machine",
  "unknown",
] as const satisfies readonly ProductCategory[];

const purchaseChannels = [
  "online",
  "store",
  "unknown",
] as const satisfies readonly PurchaseChannel[];

const returnReasons = [
  "change_of_mind",
  "faulty",
  "damaged_delivery",
  "unknown",
] as const satisfies readonly ReturnReason[];

const paymentMethods = [
  "card",
  "cash",
  "bnpl",
  "unknown",
] as const satisfies readonly PaymentMethod[];

const preferredRoutes = [
  "store",
  "postal",
  "collection",
  "engineer_callout",
  "repair_assessment",
] as const satisfies readonly ReturnRoute[];

const llmFactExtractionSchema = {
  title: "ReturnFactExtraction",
  description: "Structured facts extracted from a customer return request.",
  type: "object",
  additionalProperties: false,
  properties: {
    productCategory: {
      type: "string",
      enum: productCategories,
      description:
        "Closest MVP product category. Use software_media for DVDs, Blu-rays, CDs, video games, media, and software. Use unknown when the product cannot be identified.",
    },
    purchaseChannel: {
      type: "string",
      enum: purchaseChannels,
      description:
        "How the item was purchased. Use online for website/app/delivery/order language, store for in-store/shop language, otherwise unknown.",
    },
    returnReason: {
      type: "string",
      enum: returnReasons,
      description:
        "Customer reason for return. Use damaged_delivery only when the item arrived damaged or was damaged during delivery.",
    },
    paymentMethod: {
      type: "string",
      enum: paymentMethods,
      description:
        "Payment method only when stated. BNPL includes buy now pay later, Klarna, Clearpay, and finance.",
    },
    preferredRoute: {
      type: ["string", "null"],
      description:
        "How the customer wants to process the return, only when explicitly stated. Use store, postal, collection, engineer_callout, repair_assessment, or null.",
    },
    purchaseDate: {
      type: ["string", "null"],
      description:
        "Purchase date as YYYY-MM-DD. Convert relative dates using the current date. Tomorrow means the day after the current date, not yesterday. Use null when not stated or unclear.",
    },
    hasExtendedWarranty: {
      type: "boolean",
      description:
        "True only if the customer mentions warranty, care plan, protection plan, repair plan, or similar cover.",
    },
    isVulnerableCustomer: {
      type: "boolean",
      description:
        "True when the customer indicates vulnerability or accessibility needs such as wheelchair use, disability, housebound, or mobility limits.",
    },
    isPromotionalPeriod: {
      type: "boolean",
      description:
        "True when the customer mentions an extended/promotional returns period such as Christmas, Black Friday, holiday returns, or a promotion.",
    },
  },
  required: [
    "productCategory",
    "purchaseChannel",
    "returnReason",
    "paymentMethod",
    "preferredRoute",
    "purchaseDate",
    "hasExtendedWarranty",
    "isVulnerableCustomer",
    "isPromotionalPeriod",
  ],
} as const;

export async function extractReturnFacts(
  request: ReturnRequest | string,
  options: ExtractFactsOptions = {},
): Promise<ExtractedReturnFacts> {
  if (options.useLLM === false || !getOpenAIApiKey(options)) {
    return extractReturnFactsFallback(request, options);
  }

  try {
    return await extractReturnFactsWithLLM(request, options);
  } catch (error) {
    if (options.fallbackOnError === false) {
      throw error;
    }

    return extractReturnFactsFallback(request, options);
  }
}

export async function extractReturnFactsWithLLM(
  request: ReturnRequest | string,
  options: ExtractFactsOptions = {},
): Promise<ExtractedReturnFacts> {
  const apiKey = getOpenAIApiKey(options);

  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is required for LLM fact extraction.");
  }

  const input = getRequestInput(request);
  const today = options.today ?? new Date();
  const model = new ChatOpenAI({
    apiKey,
    model: options.model ?? process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    temperature: 0,
  });
  const structuredModel = model.withStructuredOutput<LlmExtractedReturnFacts>(
    llmFactExtractionSchema,
    {
      method: "jsonSchema",
      name: "return_fact_extraction",
      strict: true,
    },
  );
  const parsed = await structuredModel.invoke(buildExtractionPrompt(input, today));

  return normalizeLlmFacts(parsed, input, today);
}

export function extractReturnFactsFallback(
  request: ReturnRequest | string,
  options: ExtractFactsOptions = {},
): ExtractedReturnFacts {
  const input = getRequestInput(request);
  const text = normalizeText(input);
  const paymentMethod = extractPaymentMethod(text);
  const preferredRoute = extractPreferredRoute(text);
  const purchaseDate = extractPurchaseDate(text, options.today ?? new Date());
  const purchaseDateIssue = purchaseDate
    ? undefined
    : extractPurchaseDateIssue(text);
  const facts: ExtractedReturnFacts = {
    productCategory: extractProductCategory(text),
    purchaseChannel: extractPurchaseChannel(text),
    returnReason: extractReturnReason(text),
  };

  if (paymentMethod !== "unknown") {
    facts.paymentMethod = paymentMethod;
  }

  if (preferredRoute) {
    facts.preferredRoute = preferredRoute;
  }

  if (purchaseDate) {
    facts.purchaseDate = purchaseDate;
  }

  if (purchaseDateIssue) {
    facts.purchaseDateIssue = purchaseDateIssue;
  }

  if (hasExtendedWarranty(text)) {
    facts.hasExtendedWarranty = true;
  }

  if (isVulnerableCustomer(text)) {
    facts.isVulnerableCustomer = true;
  }

  if (isPromotionalPeriod(text)) {
    facts.isPromotionalPeriod = true;
  }

  return facts;
}

export const extractFacts = extractReturnFacts;

function getOpenAIApiKey(options: ExtractFactsOptions) {
  return options.apiKey ?? process.env.OPENAI_API_KEY;
}

function getRequestInput(request: ReturnRequest | string) {
  return typeof request === "string" ? request : request.input;
}

function buildExtractionPrompt(input: string, today: Date) {
  return `
Extract structured return triage facts from the customer message.

Current date: ${toIsoDate(today)}

Return only values that are supported by the customer message.
Use "unknown" for unknown enum values.
Use purchaseDate when the customer gives either an exact date or relative purchase timing.
Convert relative timing such as "yesterday", "8 days ago", "three weeks ago", or "last month" using the current date.
If the customer says the item was bought, purchased, or ordered "tomorrow", return tomorrow's future date so policy validation can ask for clarification.
Never interpret "tomorrow" as "yesterday".
For weeks, subtract 7 days per week.
Use null for purchaseDate only when the purchase date or relative timing is not stated.
Do not decide eligibility, entitlement, or route.
If the customer only states where they bought the item, set purchaseChannel but do not infer preferredRoute.
Only set preferredRoute when the customer says how they want to process the return.

Customer message:
${input}
`.trim();
}

function normalizeLlmFacts(
  rawFacts: LlmExtractedReturnFacts,
  input?: string,
  today?: Date,
): ExtractedReturnFacts {
  const facts: ExtractedReturnFacts = {
    productCategory: normalizeEnum(rawFacts.productCategory, productCategories),
    purchaseChannel: normalizeEnum(rawFacts.purchaseChannel, purchaseChannels),
    returnReason: normalizeEnum(rawFacts.returnReason, returnReasons),
  };
  const deterministicProductCategory = input
    ? extractProductCategory(normalizeText(input))
    : "unknown";
  const paymentMethod = normalizeEnum(rawFacts.paymentMethod, paymentMethods);
  const deterministicPreferredRoute = input
    ? extractPreferredRoute(normalizeText(input))
    : undefined;
  const preferredRoute =
    deterministicPreferredRoute ?? normalizePreferredRoute(rawFacts.preferredRoute);
  const purchaseDateIssue = input
    ? extractPurchaseDateIssue(normalizeText(input))
    : undefined;
  const purchaseDate = purchaseDateIssue
    ? undefined
    : correctRelativePurchaseDate(
        input,
        today,
        normalizePurchaseDate(rawFacts.purchaseDate),
      );

  if (paymentMethod !== "unknown") {
    facts.paymentMethod = paymentMethod;
  }

  if (preferredRoute) {
    facts.preferredRoute = preferredRoute;
  }

  if (
    shouldCorrectProductCategory(
      facts.productCategory,
      deterministicProductCategory,
    )
  ) {
    facts.productCategory = deterministicProductCategory;
  }

  if (purchaseDate) {
    facts.purchaseDate = purchaseDate;
  }

  if (purchaseDateIssue) {
    facts.purchaseDateIssue = purchaseDateIssue;
  }

  if (rawFacts.hasExtendedWarranty === true) {
    facts.hasExtendedWarranty = true;
  }

  if (rawFacts.isVulnerableCustomer === true) {
    facts.isVulnerableCustomer = true;
  }

  if (rawFacts.isPromotionalPeriod === true) {
    facts.isPromotionalPeriod = true;
  }

  return facts;
}

function normalizeEnum<const T extends readonly string[]>(
  value: unknown,
  allowedValues: T,
): T[number] {
  return typeof value === "string" && allowedValues.includes(value)
    ? value
    : allowedValues[allowedValues.length - 1];
}

function shouldCorrectProductCategory(
  currentCategory: ProductCategory,
  deterministicCategory: ProductCategory,
) {
  return (
    deterministicCategory !== "unknown" &&
    (currentCategory === "unknown" ||
      currentCategory === "standard" ||
      deterministicCategory === "software_media")
  );
}

function normalizePurchaseDate(value: unknown) {
  if (typeof value !== "string") {
    return undefined;
  }

  const match = value.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);

  if (!match) {
    return undefined;
  }

  return buildIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

function normalizePreferredRoute(value: unknown) {
  return typeof value === "string" &&
    (preferredRoutes as readonly string[]).includes(value)
    ? (value as ReturnRoute)
    : undefined;
}

function extractPurchaseDateIssue(text: string): PurchaseDateIssue | undefined {
  const isoDate = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);

  if (
    isoDate &&
    !buildIsoDate(Number(isoDate[1]), Number(isoDate[2]), Number(isoDate[3]))
  ) {
    return "invalid_date";
  }

  const ukDate = text.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](20\d{2})\b/);

  if (
    ukDate &&
    !buildIsoDate(Number(ukDate[3]), Number(ukDate[2]), Number(ukDate[1]))
  ) {
    return "invalid_date";
  }

  return undefined;
}

function correctRelativePurchaseDate(
  input: string | undefined,
  today: Date | undefined,
  purchaseDate: string | undefined,
) {
  if (!input || !today) {
    return purchaseDate;
  }

  const text = normalizeText(input);

  if (hasFuturePurchaseTiming(text)) {
    return toIsoDate(addUtcDays(today, 1));
  }

  return purchaseDate;
}

function normalizeText(input: string) {
  return input.toLowerCase().replace(/\s+/g, " ").trim();
}

function extractProductCategory(text: string): ProductCategory {
  if (hasAny(text, [/\bwashing[-\s]?machine\b/, /\bwasher\b/])) {
    return "washing_machine";
  }

  if (
    hasAny(text, [
      /\bmobile[-\s]?phone\b/,
      /\bsmartphone\b/,
      /\biphone\b/,
      /\bhandset\b/,
    ])
  ) {
    return "mobile_phone";
  }

  if (hasAny(text, [/\btv\b/, /\btelevision\b/, /\btelly\b/])) {
    return "tv";
  }

  if (hasAny(text, [/\blaptop\b/, /\bnotebook\b/, /\bmacbook\b/, /\bchromebook\b/])) {
    return "laptop";
  }

  if (
    hasAny(text, [
      /\bsoftware\b/,
      /\bdvd\b/,
      /\bblu[-\s]?ray\b/,
      /\bcd\b/,
      /\bvideo game\b/,
      /\bconsole game\b/,
      /\bmedia\b/,
    ])
  ) {
    return "software_media";
  }

  if (
    hasAny(text, [
      /\bheadphones?\b/,
      /\bearbuds?\b/,
      /\bkeyboard\b/,
      /\bmouse\b/,
      /\bmonitor\b/,
      /\bprinter\b/,
      /\bcamera\b/,
      /\bspeaker\b/,
      /\btablet\b/,
      /\bkettle\b/,
      /\btoaster\b/,
    ])
  ) {
    return "standard";
  }

  return "unknown";
}

function extractPurchaseChannel(text: string): PurchaseChannel {
  if (
    hasAny(text, [
      /\bin[-\s]?store\b/,
      /\bin a store\b/,
      /\bfrom a store\b/,
      /\bshop\b/,
      /\bbranch\b/,
    ])
  ) {
    return "store";
  }

  if (
    hasAny(text, [
      /\bonline\b/,
      /\bwebsite\b/,
      /\bweb site\b/,
      /\bapp\b/,
      /\bordered\b/,
      /\bdelivered\b/,
      /\bhome delivery\b/,
    ])
  ) {
    return "online";
  }

  return "unknown";
}

function extractPaymentMethod(text: string): PaymentMethod {
  if (
    hasAny(text, [
      /\bbnpl\b/,
      /\bbuy now pay later\b/,
      /\bklarna\b/,
      /\bclearpay\b/,
      /\bfinance\b/,
    ])
  ) {
    return "bnpl";
  }

  if (hasAny(text, [/\bcash\b/])) {
    return "cash";
  }

  if (
    hasAny(text, [
      /\bcard\b/,
      /\bcredit card\b/,
      /\bdebit card\b/,
      /\bvisa\b/,
      /\bmastercard\b/,
    ])
  ) {
    return "card";
  }

  return "unknown";
}

function extractPreferredRoute(text: string): ReturnRoute | undefined {
  if (
    hasAny(text, [
      /\bengineer\b/,
      /\bcall[-\s]?out\b/,
      /\bhome visit\b/,
      /\bvisit my home\b/,
    ])
  ) {
    return "engineer_callout";
  }

  if (
    hasAny(text, [
      /\brepair assessment\b/,
      /\brepair\b/,
      /\bassess(?:ed|ment)?\b/,
      /\binspect(?:ed|ion)?\b/,
    ])
  ) {
    return "repair_assessment";
  }

  if (
    hasAny(text, [
      /\bcollection\b/,
      /\bcollect it\b/,
      /\bpick it up\b/,
      /\bpicked up\b/,
      /\bpick up from me\b/,
    ])
  ) {
    return "collection";
  }

  if (
    hasAny(text, [
      /\breturn by post\b/,
      /\breturn (it|the item) by post\b/,
      /\bpostal return\b/,
      /\bpost it\b/,
      /\bpost the item\b/,
      /\bsend it back\b/,
      /\bsend by post\b/,
    ])
  ) {
    return "postal";
  }

  if (
    hasAny(text, [
      /\bin[-\s]?store return\b/,
      /\breturn (it )?in[-\s]?store\b/,
      /\breturn (it )?to (a )?(currys )?store\b/,
      /\btake (it|the item) (back )?to (a )?(currys )?store\b/,
      /\bbring (it|the item) (back )?to (a )?(currys )?store\b/,
      /\bdrop (it|the item) (off )?at (a )?(currys )?store\b/,
    ])
  ) {
    return "store";
  }

  return undefined;
}

function extractReturnReason(text: string): ReturnReason {
  if (
    hasAny(text, [
      /\barrived damaged\b/,
      /\barrived broken\b/,
      /\bdelivered damaged\b/,
      /\bdelivered broken\b/,
      /\bdamaged in delivery\b/,
      /\bdamaged on delivery\b/,
      /\bdelivery damage\b/,
      /\bbox (was )?damaged\b/,
    ])
  ) {
    return "damaged_delivery";
  }

  if (
    hasAny(text, [
      /\bchanged my mind\b/,
      /\bchange of mind\b/,
      /\bdon'?t want\b/,
      /\bdo not want\b/,
      /\bno longer want\b/,
      /\bunwanted\b/,
      /\bordered the wrong\b/,
      /\bwrong colour\b/,
      /\bwrong color\b/,
      /\bwrong size\b/,
      /\bnot suitable\b/,
    ])
  ) {
    return "change_of_mind";
  }

  if (
    hasAny(text, [
      /\bfaulty\b/,
      /\bfault\b/,
      /\bdefect\b/,
      /\bdefective\b/,
      /\bnot working\b/,
      /\bwon'?t work\b/,
      /\bstopped working\b/,
      /\bdead pixels?\b/,
      /\bbroken\b/,
      /\bno power\b/,
      /\bcracked screen\b/,
      /\bleaking\b/,
      /\bleak\b/,
    ])
  ) {
    return "faulty";
  }

  return "unknown";
}

function extractPurchaseDate(text: string, today: Date) {
  const isoDate = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);

  if (isoDate) {
    return buildIsoDate(Number(isoDate[1]), Number(isoDate[2]), Number(isoDate[3]));
  }

  const ukDate = text.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](20\d{2})\b/);

  if (ukDate) {
    return buildIsoDate(Number(ukDate[3]), Number(ukDate[2]), Number(ukDate[1]));
  }

  if (/\byesterday\b/.test(text)) {
    return toIsoDate(addUtcDays(today, -1));
  }

  if (/\btoday\b/.test(text)) {
    return toIsoDate(today);
  }

  if (hasFuturePurchaseTiming(text)) {
    return toIsoDate(addUtcDays(today, 1));
  }

  if (/\blast week\b/.test(text)) {
    return toIsoDate(addUtcDays(today, -7));
  }

  if (/\blast month\b/.test(text)) {
    return toIsoDate(addUtcMonths(today, -1));
  }

  const relativeDate = text.match(
    /\b(?:about |around |roughly |approximately )?(a|an|couple|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)(?: of)? (day|week|month)s? ago\b/,
  );

  if (!relativeDate) {
    return undefined;
  }

  const amount = parseAmount(relativeDate[1]);
  const unit = relativeDate[2];

  if (amount === null) {
    return undefined;
  }

  if (unit === "day") {
    return toIsoDate(addUtcDays(today, -amount));
  }

  if (unit === "week") {
    return toIsoDate(addUtcDays(today, -amount * 7));
  }

  return toIsoDate(addUtcMonths(today, -amount));
}

function hasExtendedWarranty(text: string) {
  return hasAny(text, [
    /\bextended warranty\b/,
    /\bwarranty\b/,
    /\bcare plan\b/,
    /\bprotection plan\b/,
    /\brepair plan\b/,
    /\bguarantee\b/,
  ]);
}

function hasFuturePurchaseTiming(text: string) {
  return hasAny(text, [
    /\b(?:bought|purchased|ordered|got)\b[^.?!]{0,80}\btomorrow\b/,
    /\btomorrow\b[^.?!]{0,80}\b(?:bought|purchased|ordered|got)\b/,
  ]);
}

function isVulnerableCustomer(text: string) {
  return hasAny(text, [
    /\bvulnerable\b/,
    /\bwheelchair\b/,
    /\bwheel chair\b/,
    /\bdisabled\b/,
    /\bdisability\b/,
    /\bmobility\b/,
    /\bhousebound\b/,
    /\bcan'?t leave home\b/,
    /\bcannot leave home\b/,
  ]);
}

function isPromotionalPeriod(text: string) {
  return hasAny(text, [
    /\bpromotional period\b/,
    /\bpromotion\b/,
    /\bpromo\b/,
    /\bextended returns?\b/,
    /\bchristmas\b/,
    /\bxmas\b/,
    /\bblack friday\b/,
    /\bholiday returns?\b/,
  ]);
}

function hasAny(text: string, patterns: RegExp[]) {
  return patterns.some((pattern) => pattern.test(text));
}

function parseAmount(value: string) {
  if (/^\d+$/.test(value)) {
    return Number(value);
  }

  const amountByWord: Record<string, number> = {
    a: 1,
    an: 1,
    couple: 2,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
  };

  return amountByWord[value] ?? null;
}

function buildIsoDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }

  return toIsoDate(date);
}

function addUtcDays(date: Date, days: number) {
  const result = startOfUtcDay(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function addUtcMonths(date: Date, months: number) {
  const result = startOfUtcDay(date);
  result.setUTCMonth(result.getUTCMonth() + months);
  return result;
}

function toIsoDate(date: Date) {
  return startOfUtcDay(date).toISOString().slice(0, 10);
}

function startOfUtcDay(date: Date) {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}
