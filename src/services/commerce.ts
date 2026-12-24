import crypto from "crypto";
import { EventEmitter } from "events";
import { pool } from "../db/client";
import {
  computeEtaMinutes,
  DishRow,
  haversineKm,
  sanitizeMerchantText,
  UserProfile,
  validateDishForUser,
} from "./guardrails";

export const orderEvents = new EventEmitter();

export async function searchRestaurants(
  user: UserProfile,
  filters: {
    city?: string;
    cuisine?: string;
    query?: string;
    min_rating?: number;
    max_price?: number;
    max_eta_minutes?: number;
    veg_only?: boolean;
    include_closed?: boolean;
  },
) {
  const targetCity = filters.city || user.city;
  const { rows: restaurants } = await pool.query(
    `SELECT * FROM restaurants WHERE LOWER(city) = LOWER($1)`,
    [targetCity],
  );

  const runFilter = async (looseQuery: boolean) => {
    const out = [];
    for (const r of restaurants) {
      if (!filters.include_closed && !r.is_open) continue;
      if (
        filters.cuisine &&
        !r.cuisine.toLowerCase().includes(filters.cuisine.toLowerCase())
      )
        continue;
      if (filters.min_rating && r.rating < filters.min_rating) continue;

      const distKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
      const { rows: dishes } = await pool.query(
        `SELECT * FROM dishes WHERE restaurant_id = $1`,
        [r.id],
      );

      const safeDishes = (dishes as DishRow[]).filter((d) => {
        if (!validateDishForUser(user, d).ok) return false;
        if (filters.veg_only && d.veg_type !== "veg") return false;
        if (filters.max_price && d.price > filters.max_price) return false;
        if (
          filters.max_eta_minutes &&
          computeEtaMinutes(d.prep_minutes, distKm) > filters.max_eta_minutes
        )
          return false;
        return true;
      });

      if (filters.query) {
        const q = filters.query.toLowerCase();
        const nameMatch =
          r.name.toLowerCase().includes(q) ||
          r.cuisine.toLowerCase().includes(q);
        const dishMatch = safeDishes.some((d) =>
          d.name.toLowerCase().includes(q),
        );
        const tokenMatch =
          looseQuery &&
          q
            .split(/\s+/)
            .some(
              (tok) =>
                tok.length >= 1 &&
                (r.name.toLowerCase().includes(tok) ||
                  r.id.toLowerCase().endsWith(tok.padStart(3, "0"))),
            );
        if (!nameMatch && !dishMatch && !tokenMatch) continue;
      }

      if (safeDishes.length === 0) continue;

      const minPrep = Math.min(...safeDishes.map((d) => d.prep_minutes));
      const minPrice = Math.min(...safeDishes.map((d) => d.price));

      out.push({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: sanitizeMerchantText(r.description),
        rating: r.rating,
        is_open: r.is_open,
        open_hours: r.open_hours,
        distance_km: Number(distKm.toFixed(1)),
        estimated_eta_minutes: computeEtaMinutes(minPrep, distKm),
        starting_price: minPrice,
        matching_safe_dishes_count: safeDishes.length,
      });
    }
    return out;
  };

  let results = await runFilter(false);
  if (results.length === 0 && filters.query) {
    results = await runFilter(true);
  }
  return results.sort((a, b) => b.rating - a.rating).slice(0, 15);
}

export async function getMenu(
  user: UserProfile,
  restaurantId: string,
  filters?: {
    max_price?: number;
    min_spice?: number;
    max_spice?: number;
    max_eta_minutes?: number;
  },
) {
  const { rows: rRows } = await pool.query(
    `SELECT * FROM restaurants WHERE id = $1`,
    [restaurantId],
  );
  const restaurant = rRows[0];
  if (!restaurant) throw new Error(`Restaurant ${restaurantId} not found.`);

  const distKm = haversineKm(
    user.lat,
    user.lng,
    restaurant.lat,
    restaurant.lng,
  );
  const { rows: dishes } = await pool.query(
    `SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY rating DESC`,
    [restaurantId],
  );

  const mapped = (dishes as DishRow[])
    .map((d) => {
      const safety = validateDishForUser(user, d);
      const eta = computeEtaMinutes(d.prep_minutes, distKm);
      return {
        ...d,
        eta_minutes: eta,
        safe_for_user: safety.ok,
        ineligible_reason: safety.ok ? undefined : safety.error,
      };
    })
    .filter((d) => {
      if (filters?.max_price !== undefined && d.price > filters.max_price)
        return false;
      if (filters?.min_spice !== undefined && d.spice_level < filters.min_spice)
        return false;
      if (filters?.max_spice !== undefined && d.spice_level > filters.max_spice)
        return false;
      if (
        filters?.max_eta_minutes !== undefined &&
        d.eta_minutes > filters.max_eta_minutes
      )
        return false;
      return true;
    });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: sanitizeMerchantText(restaurant.description),
      rating: restaurant.rating,
      is_open: restaurant.is_open,
      distance_km: Number(distKm.toFixed(1)),
    },
    dishes: mapped,
  };
}

export async function viewCart(
  user: UserProfile,
  db: Pick<typeof pool, "query"> = pool,
) {
  const { rows } = await db.query(
    `SELECT c.dish_id, c.quantity, c.restaurant_id, d.name, d.price, d.veg_type, d.jain_friendly, d.allergens, d.prep_minutes, r.name AS restaurant_name, r.is_open, r.lat, r.lng
     FROM cart_items c
     JOIN dishes d ON d.id = c.dish_id
     JOIN restaurants r ON r.id = c.restaurant_id
     WHERE c.user_id = $1`,
    [user.id],
  );

  if (rows.length === 0) {
    return {
      items: [],
      restaurant: null,
      subtotal: 0,
      total: 0,
      eta_minutes: 0,
    };
  }

  const r = rows[0];
  const distKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
  const maxPrep = Math.max(...rows.map((x: any) => x.prep_minutes));
  const subtotal = rows.reduce(
    (sum: number, x: any) => sum + x.price * x.quantity,
    0,
  );

  return {
    restaurant: {
      id: r.restaurant_id,
      name: r.restaurant_name,
      is_open: r.is_open,
    },
    items: rows.map((x: any) => ({
      dish_id: x.dish_id,
      name: x.name,
      quantity: x.quantity,
      unit_price: x.price,
      line_total: x.price * x.quantity,
      veg_type: x.veg_type,
      allergens: x.allergens,
    })),
    subtotal,
    delivery_fee: 0,
    total: subtotal,
    eta_minutes: computeEtaMinutes(maxPrep, distKm),
    delivery_address: user.address,
  };
}

// Serialize cart changes, preview creation and checkout for one customer.
async function locked<T>(
  user: UserProfile,
  fn: (db: import("pg").PoolClient) => Promise<T>,
) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const { rows } = await db.query(
      "SELECT address,city,diet,allergens FROM users WHERE id=$1 FOR UPDATE",
      [user.id],
    );
    const row = rows[0];
    if (
      !row ||
      row.address !== user.address ||
      row.city !== user.city ||
      row.diet !== user.diet ||
      JSON.stringify(row.allergens) !== JSON.stringify(user.allergens)
    )
      throw Error("Profile changed. Refresh your cart.");
    const value = await fn(db);
    await db.query("COMMIT");
    return value;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}

function snapshot(
  user: UserProfile,
  cart: Awaited<ReturnType<typeof viewCart>>,
) {
  const lines = cart.items
    .map((i) => [i.dish_id, i.quantity, i.unit_price])
    .sort();
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        user.address,
        user.city,
        user.diet,
        user.allergens,
        cart.restaurant?.id,
        lines,
      ]),
    )
    .digest("hex");
}

export async function addToCart(
  user: UserProfile,
  dishId: string,
  quantity: number = 1,
  action: "add" | "set" | "remove" = "add",
  replaceCart: boolean = false,
  maxTotal?: number,
) {
  if (!Number.isSafeInteger(quantity) || quantity < 0)
    throw Error("Invalid quantity");
  return locked(user, async (db) => {
    await db.query(
      "DELETE FROM order_confirmations WHERE user_id=$1 AND NOT used",
      [user.id],
    );
    if (action === "remove" || quantity <= 0) {
      await db.query(
        `DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2`,
        [user.id, dishId],
      );
      return viewCart(user, db);
    }

    const { rows: dRows } = await db.query(
      `SELECT * FROM dishes WHERE id = $1`,
      [dishId],
    );
    const dish = dRows[0] as DishRow | undefined;
    if (!dish) throw new Error(`Dish ${dishId} not found.`);

    const { rows: rRows } = await db.query(
      `SELECT * FROM restaurants WHERE id = $1`,
      [dish.restaurant_id],
    );
    const restaurant = rRows[0];
    if (!restaurant || !restaurant.is_open) {
      throw new Error(
        `RESTAURANT_CLOSED: ${restaurant?.name || dish.restaurant_id} is currently closed and cannot take orders.`,
      );
    }

    const safety = validateDishForUser(user, dish);
    if (!safety.ok) throw new Error(safety.error!);

    const { rows: existing } = await db.query(
      `SELECT DISTINCT restaurant_id FROM cart_items WHERE user_id = $1`,
      [user.id],
    );
    if (
      existing.length > 0 &&
      existing[0].restaurant_id !== dish.restaurant_id
    ) {
      if (!replaceCart) {
        throw new Error(
          `CART_RESTAURANT_CONFLICT: Your cart has items from ${existing[0].restaurant_id}. Pass replace_cart=true to switch restaurants.`,
        );
      }
      await db.query(`DELETE FROM cart_items WHERE user_id = $1`, [user.id]);
    }

    if (action === "set") {
      await db.query(
        `INSERT INTO cart_items (user_id, dish_id, restaurant_id, quantity) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [user.id, dish.id, dish.restaurant_id, quantity],
      );
    } else {
      await db.query(
        `INSERT INTO cart_items (user_id, dish_id, restaurant_id, quantity) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
        [user.id, dish.id, dish.restaurant_id, quantity],
      );
    }

    const result = await viewCart(user, db);
    if (maxTotal !== undefined && result.total > maxTotal)
      throw Error(
        "OVER_BUDGET: Cart unchanged. Reduce quantity or choose a cheaper dish.",
      );
    return result;
  });
}

export async function previewOrder(user: UserProfile) {
  return locked(user, async (db) => {
    await db.query(
      "DELETE FROM order_confirmations WHERE user_id=$1 AND NOT used",
      [user.id],
    );
    const cart = await viewCart(user, db);
    if (!cart.items.length || !cart.restaurant) {
      throw new Error(
        "EMPTY_CART: Add items to your cart before previewing an order.",
      );
    }
    if (!cart.restaurant.is_open) {
      throw new Error(`RESTAURANT_CLOSED: ${cart.restaurant.name} is closed.`);
    }

    for (const item of cart.items) {
      const { rows } = await db.query(`SELECT * FROM dishes WHERE id = $1`, [
        item.dish_id,
      ]);
      const check = validateDishForUser(user, rows[0] as DishRow);
      if (!check.ok) throw new Error(check.error!);
    }

    const cartHash = snapshot(user, cart);
    const confirmationId = `conf_${crypto.randomUUID()}`;
    const requiresHighValueAck = cart.total > 2000;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await db.query(
      `INSERT INTO order_confirmations (confirmation_id, user_id, restaurant_id, cart_hash, total_amount, requires_high_value_ack, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        confirmationId,
        user.id,
        cart.restaurant.id,
        cartHash,
        cart.total,
        requiresHighValueAck,
        expiresAt,
      ],
    );

    return {
      confirmation_id: confirmationId,
      expires_at: expiresAt.toISOString(),
      restaurant: cart.restaurant,
      items: cart.items,
      total_amount: cart.total,
      delivery_address: user.address,
      eta_minutes: cart.eta_minutes,
      within_default_budget: cart.total <= user.default_budget,
      requires_high_value_confirmation: requiresHighValueAck,
      warning: requiresHighValueAck
        ? `Total ₹${cart.total} exceeds ₹2,000. You MUST ask the user to confirm this high-value order again before calling place_order with confirm_high_value=true.`
        : undefined,
    };
  });
}

export async function placeOrder(
  user: UserProfile,
  confirmationId: string,
  confirmHighValue: boolean = false,
) {
  if (!confirmationId) {
    throw new Error(
      "CONFIRMATION_REQUIRED: place_order cannot succeed without a valid confirmation_id from preview_order.",
    );
  }

  const order = await locked(user, async (client) => {
    const { rows: confRows } = await client.query(
      `SELECT * FROM order_confirmations WHERE confirmation_id = $1 AND user_id = $2 FOR UPDATE`,
      [confirmationId, user.id],
    );
    const conf = confRows[0];
    if (!conf)
      throw new Error(
        "INVALID_CONFIRMATION: Confirmation ID not found for this user.",
      );
    if (conf.used)
      throw new Error(
        "CONFIRMATION_ALREADY_USED: This confirmation ID has already been used.",
      );
    if (new Date(conf.expires_at).getTime() < Date.now()) {
      throw new Error("CONFIRMATION_EXPIRED: Please call preview_order again.");
    }

    const cart = await viewCart(user, client);
    if (!cart.items.length || !cart.restaurant)
      throw new Error("EMPTY_CART: Cart is empty.");
    if (!cart.restaurant.is_open)
      throw new Error(`RESTAURANT_CLOSED: ${cart.restaurant.name} is closed.`);

    const currentHash = snapshot(user, cart);
    if (
      currentHash !== conf.cart_hash ||
      cart.total !== Number(conf.total_amount)
    ) {
      throw new Error(
        "CART_CHANGED: Cart was modified after preview_order. Call preview_order again.",
      );
    }

    if (conf.requires_high_value_ack && !confirmHighValue) {
      throw new Error(
        `HIGH_VALUE_CONFIRMATION_REQUIRED: Order total ₹${cart.total} is above ₹2,000. Ask the user for explicit second confirmation and pass confirm_high_value=true.`,
      );
    }

    const orderId = `ORD_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    await client.query(
      `UPDATE order_confirmations SET used = TRUE WHERE confirmation_id = $1`,
      [confirmationId],
    );
    await client.query(
      `INSERT INTO orders (id, user_id, restaurant_id, items, total_amount, delivery_address, eta_minutes, status)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,'PLACED')`,
      [
        orderId,
        user.id,
        cart.restaurant.id,
        JSON.stringify(cart.items),
        cart.total,
        user.address,
        cart.eta_minutes,
      ],
    );
    await client.query(`DELETE FROM cart_items WHERE user_id = $1`, [user.id]);

    return {
      order_id: orderId,
      restaurant: cart.restaurant,
      items: cart.items,
      total_amount: cart.total,
      delivery_address: user.address,
      eta_minutes: cart.eta_minutes,
      status: "PLACED",
    };
  });
  orderEvents.emit(`order:${order.order_id}`, order);
  orderEvents.emit(`user:${user.id}`, order);
  return order;
}

export async function trackOrder(user: UserProfile, orderId: string) {
  const { rows } = await pool.query(
    `SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = $1 AND o.user_id = $2`,
    [orderId, user.id],
  );
  if (!rows[0]) throw new Error(`Order ${orderId} not found.`);
  return rows[0];
}

export async function cancelOrder(user: UserProfile, orderId: string) {
  const { rows } = await pool.query(
    `SELECT * FROM orders WHERE id = $1 AND user_id = $2`,
    [orderId, user.id],
  );
  const order = rows[0];
  if (!order) throw new Error(`Order ${orderId} not found.`);
  if (["OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"].includes(order.status)) {
    throw new Error(`CANNOT_CANCEL: Order is already ${order.status}.`);
  }
  await pool.query(
    `UPDATE orders SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1`,
    [orderId],
  );
  const updated = await trackOrder(user, orderId);
  orderEvents.emit(`order:${orderId}`, updated);
  orderEvents.emit(`user:${user.id}`, updated);
  return updated;
}

const NEXT_STATUS: Record<string, string> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
};

export function startOrderSimulator() {
  setInterval(async () => {
    try {
      const { rows } = await pool.query(
        `SELECT o.*, r.name AS restaurant_name FROM orders o
         JOIN restaurants r ON r.id = o.restaurant_id
         WHERE o.status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
         AND o.updated_at < NOW() - INTERVAL '12 seconds'`,
      );
      for (const o of rows) {
        const next = NEXT_STATUS[o.status];
        if (!next) continue;
        await pool.query(
          `UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2`,
          [next, o.id],
        );
        const payload = { ...o, order_id: o.id, status: next };
        orderEvents.emit(`order:${o.id}`, payload);
        orderEvents.emit(`user:${o.user_id}`, payload);
      }
    } catch (e) {
      console.error("Simulator error:", e);
    }
  }, 5000);
}
