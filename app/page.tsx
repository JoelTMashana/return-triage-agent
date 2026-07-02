// COMMENT_LOCKED: Do not change this purpose/role comment unless the user explicitly asks.
// Purpose: Render the main customer-facing page for the Returns Triage Agent prototype.
// Role in the brief: This page should become the accessible interface where a customer
// enters a natural-language return request and sees the agent's eligibility, next-step,
// and routing decision returned from the triage API.

"use client";

import { FormEvent, useState } from "react";
import type {
  ExtractedReturnFacts,
  MissingInfoCheck,
  PolicyDecision,
  ReturnRouteChoice,
  TriageResponse,
} from "@/lib/types/returns";

interface TriageApiResult {
  response: TriageResponse;
  facts: ExtractedReturnFacts;
  latestFacts: ExtractedReturnFacts;
  missingInfo: MissingInfoCheck;
  decision?: PolicyDecision;
  routeChoice?: ReturnRouteChoice;
  trace: Array<{
    node: string;
    summary: string;
  }>;
}

interface ChatMessage {
  id: number;
  role: "customer" | "agent" | "system";
  text: string;
}

export default function Home() {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [previousFacts, setPreviousFacts] = useState<ExtractedReturnFacts>();
  const [lastResult, setLastResult] = useState<TriageApiResult>();
  const [isSending, setIsSending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedInput = input.trim();

    if (!trimmedInput || isSending) {
      return;
    }

    const customerMessage: ChatMessage = {
      id: Date.now(),
      role: "customer",
      text: trimmedInput,
    };

    setMessages((currentMessages) => [...currentMessages, customerMessage]);
    setInput("");
    setIsSending(true);

    try {
      const response = await fetch("/api/triage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          input: trimmedInput,
          previousFacts,
        }),
      });

      const body = await response.json();

      if (!response.ok) {
        throw new Error(body?.error?.message ?? "The request failed.");
      }

      const result = body as TriageApiResult;
      setPreviousFacts(result.facts);
      setLastResult(result);
      setMessages((currentMessages) => [
        ...currentMessages,
        {
          id: Date.now() + 1,
          role: "agent",
          text: result.response.message,
        },
      ]);
    } catch (error) {
      setMessages((currentMessages) => [
        ...currentMessages,
        {
          id: Date.now() + 1,
          role: "system",
          text:
            error instanceof Error
              ? error.message
              : "The triage request could not be processed.",
        },
      ]);
    } finally {
      setIsSending(false);
    }
  }

  function handleClear() {
    setInput("");
    setMessages([]);
    setPreviousFacts(undefined);
    setLastResult(undefined);
  }

  return (
    <main className="min-h-screen bg-[#f6f7f9] px-8 py-10 text-[#1d2430]">
      <section className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <label htmlFor="return-request" className="text-sm font-medium">
            Customer request
          </label>
          <textarea
            id="return-request"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            className="min-h-32 resize-y rounded border border-[#bcc6d3] bg-white p-4 text-base leading-6 outline-none focus:border-[#3457d5] focus:ring-2 focus:ring-[#3457d5]/20"
            placeholder="I bought a Samsung TV three weeks ago but it has dead pixels."
          />
          <div className="flex gap-3">
            <button
              type="submit"
              disabled={isSending || input.trim().length === 0}
              className="rounded bg-[#3457d5] px-5 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-[#9aa7bd]"
            >
              {isSending ? "Sending..." : "Send"}
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="rounded border border-[#bcc6d3] bg-white px-5 py-2 text-sm font-semibold text-[#263244]"
            >
              Clear history
            </button>
          </div>
        </form>

        <section className="rounded border border-[#d8dde6] bg-white">
          <div className="border-b border-[#e1e5ec] px-4 py-3">
            <h2 className="text-base font-semibold">Message history</h2>
          </div>
          <div className="flex min-h-72 max-h-[420px] flex-col gap-3 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <p className="text-sm text-[#6b7788]">
                No messages yet. Send a return request to start.
              </p>
            ) : (
              messages.map((message) => (
                <article
                  key={message.id}
                  className={
                    message.role === "customer"
                      ? "self-end rounded bg-[#e8edff] px-4 py-3 text-sm"
                      : message.role === "agent"
                        ? "self-start rounded bg-[#f0f3f7] px-4 py-3 text-sm"
                        : "self-start rounded bg-[#fff3d9] px-4 py-3 text-sm"
                  }
                >
                  <div className="mb-1 text-xs font-semibold uppercase text-[#596679]">
                    {message.role === "customer" ? "Customer" : message.role}
                  </div>
                  <p className="whitespace-pre-wrap leading-6">{message.text}</p>
                </article>
              ))
            )}
          </div>
        </section>

        {lastResult ? (
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded border border-[#d8dde6] bg-white p-4">
              <h2 className="text-base font-semibold">Current facts</h2>
              <pre className="mt-3 overflow-auto rounded bg-[#f6f7f9] p-3 text-xs leading-5">
                {JSON.stringify(lastResult.facts, null, 2)}
              </pre>
            </div>
            <div className="rounded border border-[#d8dde6] bg-white p-4">
              <h2 className="text-base font-semibold">Decision</h2>
              <pre className="mt-3 overflow-auto rounded bg-[#f6f7f9] p-3 text-xs leading-5">
                {JSON.stringify(
                  lastResult.routeChoice ?? lastResult.decision ?? lastResult.missingInfo,
                  null,
                  2,
                )}
              </pre>
            </div>
          </section>
        ) : null}
      </section>
    </main>
  );
}
