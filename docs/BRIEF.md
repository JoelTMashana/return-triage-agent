Currys processes approximately 400,000 customer returns annually across online and in-store
channels. Currently, return requests require manual assessment by customer service
colleagues to determine eligibility, routing, and next steps. This creates bottlenecks during
peak periods and inconsistent customer experiences depending on which colleague handles
the request.

The returns process involves multiple decision points:

• Is the product within the return window? (Online: 21 days for standard items, 14 days
  for software/media. In-store: varies by payment method and product category)
• Does the return reason trigger different handling? (Change of mind vs faulty vs
  damaged in delivery)
• Where should it be processed? (Store return, postal return, engineer call-out)
• What's the customer entitled to? (Full refund, exchange only, repair assessment)
• Are there exceptions to consider? (Extended warranties, promotional periods,
  vulnerable customers)

The Task

Using a generative AI coding platform of your choice, build and deploy a working prototype
of a Returns Triage Agent.

Your solution must:

1. Accept a customer return request as natural language input (e.g., "I bought a Samsung
   TV three weeks ago but it's got dead pixels" or "Changed my mind about the laptop I
   ordered, want to return it")
2. Extract relevant information and make routing decisions based on business rules
3. Generate an appropriate response indicating:
   o Whether the return is eligible
   o What the customer needs to do next
   o Where/how the return should be processed
4. Demonstrate some form of agentic behaviour - this is not a single LLM call. Show
   orchestration, decision-making, or tool use
5. Be accessible via a simple interface (web UI, API endpoint, or command-line - your
   choice)
