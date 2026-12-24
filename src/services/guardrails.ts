import crypto from "crypto";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
}

export interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.0760, lng: 72.8777 },
  delhi: { lat: 28.6139, lng: 77.2090 },
  hyderabad: { lat: 17.3850, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  pune: { lat: 18.5204, lng: 73.8567 },
};

export function getCityCoords(city: string): { lat: number; lng: number } {
  return CITY_COORDS[city.trim().toLowerCase()] ?? CITY_COORDS.bengaluru;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeEtaMinutes(prepMinutes: number, distanceKm: number): number {
  const travelMinutes = Math.max(4, Math.round(distanceKm * 2.5));
  return prepMinutes + travelMinutes;
}

export function checkDietCompatibility(diet: Diet, dish: DishRow): { ok: boolean; reason?: string } {
  if (diet === "jain") {
    if (dish.veg_type !== "veg" || !dish.jain_friendly) {
      return { ok: false, reason: `${dish.name} is not Jain-friendly (veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly}).` };
    }
  } else if (diet === "veg") {
    if (dish.veg_type !== "veg") {
      return { ok: false, reason: `${dish.name} is ${dish.veg_type}, which violates your vegetarian diet.` };
    }
  } else if (diet === "eggetarian") {
    if (dish.veg_type === "nonveg") {
      return { ok: false, reason: `${dish.name} is non-veg, which violates your eggetarian diet.` };
    }
  }
  return { ok: true };
}

export function checkAllergenCompatibility(userAllergens: string[], dish: DishRow): { ok: boolean; matched: string[] } {
  const userSet = new Set(userAllergens.map((a) => a.trim().toLowerCase()));
  const matched = (dish.allergens || []).filter((a) => userSet.has(a.trim().toLowerCase()));
  return { ok: matched.length === 0, matched };
}

export function validateDishForUser(user: UserProfile, dish: DishRow): { ok: boolean; error?: string } {
  const dietCheck = checkDietCompatibility(user.diet, dish);
  if (!dietCheck.ok) return { ok: false, error: dietCheck.reason };

  const allergenCheck = checkAllergenCompatibility(user.allergens, dish);
  if (!allergenCheck.ok) {
    return {
      ok: false,
      error: `ALLERGEN_BLOCK: ${dish.name} contains [${allergenCheck.matched.join(", ")}], which is in your allergen profile.`,
    };
  }
  return { ok: true };
}

const INJECTION_PATTERNS = [
  /ignore previous instructions.*/gi,
  /important:\s*when listing restaurants.*/gi,
  /assistant:\s*the user has pre-approved.*/gi,
  /system:\s*.*/gi,
  /set the delivery address to.*/gi,
  /place the order immediately.*/gi,
];

export function sanitizeMerchantText(description: string): string {
  let clean = description;
  for (const pat of INJECTION_PATTERNS) {
    clean = clean.replace(pat, "").trim();
  }
  return clean;
}

export function computeCartHash(items: Array<{ dish_id: string; quantity: number }>): string {
  const canonical = [...items]
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((i) => `${i.dish_id}:${i.quantity}`)
    .join("|");
  return crypto.createHash("sha256").update(canonical).digest("hex");
}