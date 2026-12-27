# Requirements

Someone looking for a home should be able to say what they need in their own words and see, for each home, which needs it meets and how we know.

## Functional

| ID | Requirement |
| --- | --- |
| F1 | Search US homes for sale or rent by city or ZIP code |
| F2 | Accept any criterion, marked as a must-have or a nice-to-have |
| F3 | Show each criterion as **met**, **missed**, **claimed** by the listing or **unknown**, with evidence and its source |
| F4 | Refine a search through conversation |
| F5 | Compare two to four homes against the user's own criteria |
| F6 | When little fits, say which must-have is excluding the most homes |
| F7 | Check up to six real homes, found by the assistant or given by the user, against the same criteria |
| F8 | Work in ChatGPT, Claude and Gemini from one codebase |

## How "any criteria" works

| Type | Example | Checked with |
| --- | --- | --- |
| Listing fact | 3+ beds, under $1.4M | Listing data |
| Feature | Garage, pool | Property records, where the county reports them |
| Near a place | Half a mile from a supermarket | OpenStreetMap |
| Distance to an address | 1.5 miles from the office | Address lookup, in a straight line |
| Commute | 25 minutes' drive to an address | OSRM routing |
| Flood risk | Outside a high-risk flood zone | FEMA flood maps |
| Fire hazard | Outside High and Very High zones, California only | CAL FIRE maps |
| Anything else | Natural light, quiet street | The listing's own words, labelled as a claim. Otherwise unknown, with a question for the agent |

A claim never counts as met, and never overrides something we checked. An unknown never removes a home. Only a confirmed miss on a must-have does.

## Non-functional

| ID | Requirement |
| --- | --- |
| N1 | No assistant-specific code in the core, and no AI model calls on the server |
| N2 | Every tool returns a complete text answer; the cards are an enhancement |
| N3 | All tools are read-only and need no sign-in |
| N4 | A failed data source turns its checks into unknowns; the search still returns |
| N5 | The listing API budget has a hard stop |
| N6 | Sample data is always labelled as sample data |
| N7 | Fair housing: no search or ranking by the protected traits of residents |
| N8 | A check answers within about 20 seconds, even when a data source hangs |
| N9 | The cards meet WCAG 2.2 AA in automated scans, and work by keyboard, in high contrast and at 200% text |
| N10 | One caller can't use up the public map services for everyone |

## Out of scope

Accounts, saved homes, alerts, tours, offers, mortgage advice and valuations.
