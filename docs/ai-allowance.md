# AI allowance and research routing

Human Penned exposes one monthly AI allowance rather than separate action quotas.
The server enforces it before every request and shows the writer only the percentage
used.

## Plans

| Plan | Price | Model | Monthly units | Approximate maximum provider cost |
| --- | ---: | --- | ---: | ---: |
| Free | $0 | `gpt-5.6-luna` | 250,000 | $0.05 |
| Pro | $10/month | `gpt-5.6-sol` | 2,000,000 | $4.00 |

One Luna model-input token is one unit. Output tokens use six units, matching the
current input/output price ratio. Pro editorial calls use Sol and are charged at
2.5 allowance units per input-equivalent token, matching Sol's 2.5-times-higher
input and output prices. Research performed by Luna is converted into the same
allowance units. This keeps the Pro plan's maximum provider cost at approximately
$4 without changing the writer-facing allowance. The UI prompts Free writers to
upgrade at 75% usage and prevents further AI requests at 100%; writing remains
free.

Editorial review is a single-model pass. Sol sees all available document context
for Pro requests rather than receiving only passages selected by a cheaper model.
Luna remains responsible for bounded search-cost decisions: an unnecessary search
can be explicitly rejected or retried, while a cheap editorial gate could silently
hide an important issue from the stronger model.

## Fact-checking tools

Research has no arbitrary per-pass search-count cap. The real monthly allowance is
the hard limit.

1. Use the Wikipedia API without a per-call fee for stable background facts.
2. When `BRAVE_SEARCH_API_KEY` is configured, use Brave Search for current or
   source-critical claims. Its current $5/1,000 request price is charged as half an
   OpenAI web-search call.
3. Use OpenAI web search as the one-cent last resort when cheaper evidence is
   unavailable or inadequate.

Wikipedia and Brave are available automatically on every assistant turn; writers
do not have to enable web access before asking for a fact check. The **Deep**
control opts into the higher-cost OpenAI web-search fallback only. If it is off,
the assistant stops after Wikipedia and Brave rather than silently using OpenAI
search.

Every paid search request passes through a separate Luna decision. The gate sees
the proposed query, its purpose, prior findings, and remaining allowance. It
approves distinct material fact checks and rejects redundant, vague, merely
interesting, or prose-hunting searches. Follow-up searches are allowed when an
earlier result exposes a new material uncertainty.

Research turns temporarily reserve the remaining allowance to prevent concurrent
requests from overspending it. Only actual token and search usage is charged; the
unused reservation is released after the response.

The admin dashboard records attempts, successes, failures, average latency, and
last success separately for Wikipedia, Brave, and OpenAI web search. The older
aggregate web-request count represents paid Brave and OpenAI calls only.
