# Paper 4 — Interactive Revision Tool

A single-page web app that lets students sit OCR A Level CS Year 12 KPI Mock **Paper 4** and get
immediate feedback on their answers. Short / structured questions are marked **locally in the
browser**; every free-text "explain", "describe" and the extended-response question is marked by
**AI** through a Cloudflare Pages Function that calls the Anthropic API.

## How it works

```
┌──────────────────────────┐         ┌────────────────────────────┐
│  Browser (single-file)   │ ──────▶ │  Cloudflare Pages          │
│  index.html + app.js     │ static  │  - serves the static files │
│  - questions data        │         │  - /api/feedback function  │
│  - localStorage progress │ ◀────── │    calls Anthropic API     │
└──────────────────────────┘  JSON   └────────────────────────────┘
                                                │
                                                ▼
                                       ┌────────────────────┐
                                       │ Anthropic Messages │
                                       │ /v1/messages API   │
                                       └────────────────────┘
```

- Student types their answer.
- "Check answer" → marked locally (no network).
- "Get AI feedback" → POSTs the question, the student's answer and the mark scheme to
  `/api/feedback`, which calls Anthropic with your secret API key.
- Progress (running mark and answer drafts) is saved in `localStorage` so closing the tab
  doesn't lose work.

No personal data leaves the browser except the question content + student answer when AI
feedback is requested.

## Question coverage

| Question | Topic | Marker |
| -------- | ----- | ------ |
| Q1 — Buses (X/Y/Z), Von Neumann vs Harvard | 1.1.1 | AI |
| Q2 — Pipelining + multicore | 1.1.2 | AI |
| Q3 — Magnetic vs flash, RAM vs CPU | 1.1.3 | AI |
| Q4 — Kernel + Round Robin scheduling | 1.2.1 | AI |
| Q5 — LMC multiplication: trace, debug, write | 1.2.4 | AI |
| Q6 — SQL JOINs (cinema schema, no aggregates) | 1.3.2 | AI |
| Q7 — Packet switching (AI) + 4 TCP/IP layer matching radios | 1.3.3 | AI + local |
| Q8 — Message-board JS: trace, selector, rewrite | 1.3.4 | AI |
| Q9 — Two's complement, left shift, range, UNICODE | 1.4.1 | AI |
| Q10 — Queue class + 2D array pixel count | 1.4.2 | AI |
| Q11 — Alarm Boolean expression + truth table grid | 1.4.3 | AI + local |
| Q12 — Recursive Fibonacci + disadvantage | 2.2.1 | AI |
| Q13 — Tree post-order + completing post-order pseudocode | 2.3.1 | AI |
| Q14 — Insertion vs bubble sort on a leaderboard (extended) | 2.3.1 | AI |

Local markers handle only the structural inputs (radios for Q7's TCP/IP layer matching, matrix
for Q11's truth table). Every free-text answer goes to AI per the design brief.

## Deploy to Cloudflare Pages

### 1. Push these files to a Git repo or upload as a directory

```
index.html
app.js
_headers
functions/
  api/
    feedback.js
README.md
```

### 2. Create a Cloudflare Pages project

In the Cloudflare dashboard:

- **Pages → Create application → Connect to Git** (or upload the directory directly).
- **Build settings**: leave the build command **blank**. Set the **build output directory** to
  `/` (project root). There is no build step.
- Deploy.

### 3. Add the Anthropic API key as a secret

The Function reads `env.ANTHROPIC_API_KEY`. To set it:

- **Pages project → Settings → Environment variables**
- Add a variable named **`ANTHROPIC_API_KEY`** with your `sk-ant-...` key.
- Click the **Encrypt** toggle so it is stored as a secret, not plain text.
- Apply to **Production** (and Preview, if you want preview deploys to mark answers too).
- Trigger a redeploy (Pages → Deployments → Retry deployment).

### 4. Test it

- Visit your `*.pages.dev` URL.
- Open Question 1(a). Type a short answer. Click **Get AI feedback** — you should get a
  marked response within a few seconds.
- Question 7(b) (TCP/IP layer matching) should mark instantly with no network call.

## Customisation

### Switching the AI model

In `functions/api/feedback.js`, change the `model` field. Sonnet 4.6 is a good price /
quality balance. Use Haiku 4.5 for cheaper marking, Opus 4.7 for the highest quality.

```js
model: "claude-sonnet-4-6",     // current default
// model: "claude-haiku-4-5-20251001",  // cheapest
// model: "claude-opus-4-7",            // highest quality
```

### Wiping student progress

The site stores progress in `localStorage` under keys `p4-progress-v1` and `p4-answers-v1`.
These are paper-specific, so a student can have Paper 3 and Paper 4 progress saved in the same
browser without one overwriting the other. The "Reset" button in the masthead clears both
Paper 4 keys and reloads.

## Local development

There's no build step. To preview locally without the AI:

```bash
npx serve .
```

The static page works fine, and the **Get AI feedback** button will return an error
("Server is not configured") — which is the correct behaviour without a key.

To test the function locally with a key, install Wrangler:

```bash
npm install -g wrangler
echo "ANTHROPIC_API_KEY=sk-ant-..." > .dev.vars
wrangler pages dev . --binding-from-env
```

Then visit `http://localhost:8788`.

## Privacy & security

- The Anthropic API key is **never** exposed to the browser — it lives only in the Function
  environment.
- The Function does not log the student's answer.
- CORS is permissive (`*`) because the site and the API live on the same Pages project
  domain — tighten this if you fork it for a different setup.
