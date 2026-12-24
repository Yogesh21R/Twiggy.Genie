# Twiggy Genie architecture

```mermaid
flowchart TD
  U[React web app] -->|JWT and chat history| A[Express API]
  A --> G[Genie agent]
  G -->|Discovery and planning| L[Gemini]
  G -->|Authenticated tool calls| M[MCP server]
  M --> C[Commerce services]
  A -->|Cart and orders| C
  C --> P[(PostgreSQL)]
  T[Order simulator] --> P
  T --> E[Per-user events]
  C --> E
  E -->|SSE| U
```

## Checkout

The API authenticates the user. The agent calls /mcp with the same bearer token. A preview checks the cart and issues a user-bound confirmation that expires after ten minutes. The browser retains the preview ID for the next turn. Typed consent and the confirmation button use the same handler. A browser refresh requires a new review.

The handler skips model planning on confirmation. For a high-value order the first approval rotates the confirmation ID and requests a second explicit approval. Placement locks the user and confirmation rows, verifies the snapshot and expiry, marks the confirmation used, inserts the order and empties the cart in one transaction. The API emits the order event after commit.

## Data model

| Table | Purpose |
| --- | --- |
| users | Account, password hash, preferences, address and budget |
| restaurants | Location, cuisine, rating and open flag |
| dishes | Restaurant reference, price, allergens and preparation time |
| cart_items | User and dish form the primary key. Each row holds a quantity |
| order_confirmations | Preview ID, user, snapshot hash, total, expiry, high-value flag and used state |
| orders | User and restaurant references, item snapshot, total, address, ETA and lifecycle status |

## Interfaces

- Authentication uses POST /api/auth/signup, /api/auth/login and /api/eval/token. GET and PATCH /api/profile read and update preferences.
- GET /api/restaurants and /api/restaurants/:id/menu support browsing. GET and POST /api/cart read and edit the cart.
- POST /api/chat streams the agent response. GET /api/orders returns history and GET /api/orders/stream sends updates.
- /mcp exposes search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order and cancel_order.

## Trade-offs

- Per-user locking prevents competing checkouts but serializes cart edits for that user.
- Conversation history lives in the browser. The database retains cart and order state. A lost stream can be reconciled by refreshing order history.
- The simulator and live events run in one Node process. Multiple instances would need a coordinated worker and a shared event channel.
- The app estimates travel from stored coordinates and uses simulated delivery stages. It does not integrate a courier or payment provider.
