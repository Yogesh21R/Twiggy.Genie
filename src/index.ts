import express from "express";
import fs from "fs";
import path from "path";
import dotenv from "dotenv";
dotenv.config();

import {
  createEvalTokenHandler,
  loginHandler,
  requireAuth,
  signupHandler,
  updateProfileHandler,
} from "./services/auth";
import * as commerce from "./services/commerce";
import { handleMcpRequest } from "./mcp/server";
import { runGenieTurn } from "./agent/genie";
import { pool } from "./db/client";
import { UserProfile } from "./services/guardrails";

const app = express();
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true }));
app.post("/api/eval/token", createEvalTokenHandler);

app.post("/api/auth/signup", signupHandler);
app.post("/api/auth/login", loginHandler);
app.get("/api/profile", requireAuth, (req, res) =>
  res.json({ user: (req as any).user }),
);
app.patch("/api/profile", requireAuth, updateProfileHandler);

app.get("/api/restaurants", requireAuth, async (req, res) => {
  try {
    const user = (req as any).user as UserProfile;
    const data = await commerce.searchRestaurants(user, {
      city: req.query.city as string,
      cuisine: req.query.cuisine as string,
      query: req.query.q as string,
      max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
      max_eta_minutes: req.query.max_eta
        ? Number(req.query.max_eta)
        : undefined,
      min_rating: req.query.min_rating
        ? Number(req.query.min_rating)
        : undefined,
      veg_only: req.query.veg_only === "true",
    });
    res.json({ restaurants: data });
  } catch (e: any) {
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/restaurants/:id/menu", requireAuth, async (req, res) => {
  try {
    res.json(await commerce.getMenu((req as any).user, req.params.id));
  } catch (e: any) {
    res.status(404).json({ error: e.message });
  }
});

app.get("/api/cart", requireAuth, async (req, res) =>
  res.json(await commerce.viewCart((req as any).user)),
);
app.post("/api/cart", requireAuth, async (req, res) => {
  try {
    const {
      dish_id,
      quantity = 1,
      action = "add",
      replace_cart = false,
    } = req.body;
    res.json(
      await commerce.addToCart(
        (req as any).user,
        dish_id,
        quantity,
        action,
        replace_cart,
      ),
    );
  } catch (e: any) {
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/orders", requireAuth, async (req, res) => {
  const user = (req as any).user as UserProfile;
  const { rows } = await pool.query(
    `SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.user_id = $1 ORDER BY o.placed_at DESC`,
    [user.id],
  );
  res.json({ orders: rows });
});

app.get("/api/orders/stream", requireAuth, (req, res) => {
  const user = (req as any).user as UserProfile;
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  const listener = (payload: any) =>
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  commerce.orderEvents.on(`user:${user.id}`, listener);
  res.flushHeaders();
  res.on("close", () => commerce.orderEvents.off(`user:${user.id}`, listener));
});

app.post("/mcp", requireAuth, handleMcpRequest);
app.get("/mcp", requireAuth, handleMcpRequest);
app.delete("/mcp", requireAuth, handleMcpRequest);

app.post("/api/chat", requireAuth, async (req, res) => {
  const user = (req as any).user as UserProfile;
  const token = req.headers.authorization!.slice("Bearer ".length).trim();
  const { messages } = req.body;

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  try {
    const result = await runGenieTurn(
      user,
      token,
      messages,
      (ev) => {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      },
      req.body.previewId,
    );
    res.write(`data: ${JSON.stringify({ type: "done", data: result })}\n\n`);
  } catch (err: any) {
    res.write(
      `data: ${JSON.stringify({ type: "error", data: { error: err.message } })}\n\n`,
    );
  } finally {
    res.end();
  }
});

app.use(express.static(path.join(process.cwd(), "web/dist")));
app.get("*", (_req, res) => {
  const idx = path.join(process.cwd(), "web/dist/index.html");
  if (fs.existsSync(idx)) return res.sendFile(idx);
  res.send("Twiggy Genie API & MCP Server running. Run dev:web or build web/.");
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => {
  console.log(`Twiggy Genie listening on port ${PORT}`);
  commerce.startOrderSimulator();
});
