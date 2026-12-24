# Twiggy Genie

A food-ordering demo for India AI Open, Round 2. Ask for a dish, review the cart and confirm a simulated order. The bundled challenge dataset covers 120 restaurants and 3,000 dishes across six Indian cities.

## Try it

Select **Instant Guest Session** for a new test account without a shared password. You can also sign up with a test email and password. Choose a city, set dietary preferences and save the profile.

1. Ask “Get me a dessert under ₹150”.
2. Check the dish, quantity, total and address. Use the minus or plus controls and **Review cart** to make changes.
3. Type “yes” or click **Yes, Place Order** once. Look for an order ID and an empty cart.
4. Type “yes” again. No new item or order should appear.

## Run locally

Use Node.js 22.12+ or 24, npm, PostgreSQL and a Gemini API key. Run these commands from the repository root in Windows PowerShell.

~~~powershell
npm.cmd ci
npm.cmd --prefix web ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
~~~

Put the last command's output into JWT_SECRET in the local .env. Set DATABASE_URL to a PostgreSQL connection string and LLM_API_KEY to your own key. Keep .env private. Use a verified TLS connection for hosted Postgres. The model and its OpenAI-compatible endpoint can be changed in .env.

For a new database, run `npm.cmd run seed` once. It creates tables and upserts the supplied restaurants and dishes. Use two terminals for development.

| Terminal | Command | Address |
| --- | --- | --- |
| API | `npm.cmd run dev` | http://localhost:3000/health |
| Web | `npm.cmd run dev:web` | http://localhost:5173 |

## Feature status

| Area | Implementation |
| --- | --- |
| Profile | JWT sign-in, guest session, diet, allergens, city, address and budget |
| Discovery | Restaurant and menu tools, estimated travel and prep time |
| Ordering | Single-restaurant cart, preview, one-time confirmation and extra approval above ₹2,000 in web chat |
| Tracking | Simulated status changes, server-sent events and cancellation tool |
| Evaluation | 40 sample intents. Live model evaluation requires a configured account and running API |

No payment or physical delivery occurs. Location estimates use city coordinates. Dietary checks rely on the dataset.

## Verify

- `npm.cmd test` runs the five guardrail tests.
- `npm.cmd run test:checkout` uses an isolated in-memory PostgreSQL engine and simulated model on ports 37845 and 37846. It checks duplicate confirmations, stale previews, cart totals, order events and high-value approval.
- `npm.cmd run typecheck` checks backend TypeScript. `npm.cmd run build` bundles the web app and API.
- `npm.cmd run eval` uses live model calls and creates test users. Use a test database and check model quota first. The reported cost is an estimate using fixed assumptions. No live evaluation score is claimed here.

## Hosting

Use a Node web service with persistent PostgreSQL. Install both sets of dependencies including development packages, run `npm run build`, then `npm start`. Set the environment variables in the host's secret settings. The server serves web/dist and the API on the same port. Verify /health, guest sign-in, chat and tracking in a private window. Limit public access to the evaluation endpoint and set rate and spending limits before exposing the app.

## AI usage log

- ChatGPT helped with project setup, dependency troubleshooting and database configuration.
- ChatGPT traced repeated cart additions and generated changes to checkout, cart editing and event handling. It ran local regression checks with a simulated model and prepared the repository documentation.
- At runtime Gemini interprets requests and selects tools. The web checkout handler processes explicit confirmations separately.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the data model and trade-offs.
