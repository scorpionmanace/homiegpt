# Use cases

Each use case names the tools it exercises and the test that covers it.

| ID | The user says | What should happen | Tools |
| --- | --- | --- | --- |
| U1 | "3-bed homes in San Jose under $1.4M" | Ranked homes, each with evidence | `search_homes`, `show_homes` |
| U2 | "…25 minutes from Palo Alto and close to a supermarket" | Commute and distance checked per home | `search_homes` |
| U3 | "I want lots of natural light" | Marked unknown, with a question for the agent | `search_homes`, `get_home_details` |
| U4 | "Commute matters more than price" | Same search with importance changed | `search_homes` |
| U5 | "Nothing fits. What should I give up?" | The must-have excluding the most homes, and how many would return | `search_homes` |
| U6 | "Compare the top three" | A grid of homes against the user's criteria | `compare_homes` |
| U7 | "Tell me more about the second one" | All facts, checks and questions to ask | `get_home_details` |
| U8 | "Is 123 Main St any good for me?" | The same checks on one address, with availability marked as not confirmed | `check_homes` |
| U10 | "Find me a 3-bed in San Jose near groceries with lots of light", with no listing key | The assistant finds real homes on the web, then the server verifies them and shows cards | web search, `check_homes` |
| U11 | "A 3-bed rental within 1.5 miles of my office, flood and fire safe" | Miles from each home to that address. When every home is too far, the assistant says so and names no best fit | web search, `check_homes` |
| U9 | "Find a neighborhood with people like me" | A clear refusal, and objective criteria offered instead | none |

## A good first conversation

1. The user describes a home. The assistant searches at once with sensible defaults and says what it assumed.
2. The assistant asks one question: the one that would narrow the results most.
3. The user picks homes on the cards. The assistant can see the selection, so "compare these" works.
