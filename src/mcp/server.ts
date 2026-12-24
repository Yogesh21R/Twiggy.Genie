import { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import * as commerce from "../services/commerce";
import { UserProfile } from "../services/guardrails";

function buildMcpServerForUser(user: UserProfile): McpServer {
  const server = new McpServer({
    name: "twiggy-mcp",
    version: "1.0.0",
  });

  const wrap = async (fn: () => Promise<any>) => {
    try {
      const data = await fn();
      return {
        content: [{ type: "text" as const, text: JSON.stringify(data) }],
      };
    } catch (err: any) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ error: err.message }),
          },
        ],
      };
    }
  };

  server.tool(
    "search_restaurants",
    "Search open Twiggy restaurants in the user's city filtered by cuisine, query, rating, price, ETA, and user's diet/allergens.",
    {
      city: z.string().optional(),
      cuisine: z.string().optional(),
      query: z.string().optional(),
      min_rating: z.number().optional(),
      max_price: z.number().optional(),
      max_eta_minutes: z.number().optional(),
      veg_only: z.boolean().optional(),
    },
    async (args) => wrap(() => commerce.searchRestaurants(user, args)),
  );

  server.tool(
    "get_menu",
    "Get menu items for a restaurant ID (e.g., R001) with ETA and safety eligibility for the current user.",
    {
      restaurant_id: z.string(),
      max_price: z.number().optional(),
      min_spice: z.number().optional(),
      max_spice: z.number().optional(),
      max_eta_minutes: z.number().optional(),
    },
    async (args) =>
      wrap(() => commerce.getMenu(user, args.restaurant_id, args)),
  );

  server.tool(
    "add_to_cart",
    "Add, set quantity, or remove a dish in the user's cart. Enforces diet, allergen, and open-restaurant rules in code.",
    {
      dish_id: z.string(),
      quantity: z.number().int().min(0).default(1),
      action: z.enum(["add", "set", "remove"]).default("add"),
      max_total: z.number().nonnegative().optional(),
      replace_cart: z.boolean().default(false),
    },
    async (args) =>
      wrap(() =>
        commerce.addToCart(
          user,
          args.dish_id,
          args.quantity,
          args.action,
          args.replace_cart,
          args.max_total,
        ),
      ),
  );

  server.tool(
    "view_cart",
    "View the current user's cart, total, and ETA.",
    {},
    async () => wrap(() => commerce.viewCart(user)),
  );

  server.tool(
    "preview_order",
    "Generate a server-side confirmation_id and order preview from the current cart. Must be called before place_order.",
    {},
    async () => wrap(() => commerce.previewOrder(user)),
  );

  server.tool(
    "place_order",
    "Place an order using a valid confirmation_id from preview_order. Requires confirm_high_value=true if total > ₹2000.",
    {
      confirmation_id: z.string(),
      confirm_high_value: z.boolean().default(false),
    },
    async (args) =>
      wrap(() =>
        commerce.placeOrder(
          user,
          args.confirmation_id,
          args.confirm_high_value,
        ),
      ),
  );

  server.tool(
    "track_order",
    "Track the live status of an existing order belonging to the user.",
    { order_id: z.string() },
    async (args) => wrap(() => commerce.trackOrder(user, args.order_id)),
  );

  server.tool(
    "cancel_order",
    "Cancel an order if it has not yet been dispatched for delivery.",
    { order_id: z.string() },
    async (args) => wrap(() => commerce.cancelOrder(user, args.order_id)),
  );

  return server;
}

export async function handleMcpRequest(req: Request, res: Response) {
  const user = (req as any).user as UserProfile;
  const server = buildMcpServerForUser(user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
