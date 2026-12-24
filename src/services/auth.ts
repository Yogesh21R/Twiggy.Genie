import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Request, Response, NextFunction } from "express";
import { pool } from "../db/client";
import { Diet, getCityCoords, UserProfile } from "./guardrails";

const JWT_SECRET = process.env.JWT_SECRET || "";
if (JWT_SECRET.length < 32 || JWT_SECRET.startsWith("replace-with-")) throw new Error("Set a fresh JWT_SECRET of at least 32 characters in .env");

export function signUserToken(userId: string): string {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: "30d" });
}

export async function getUserById(userId: string): Promise<UserProfile | null> {
  const { rows } = await pool.query(
    `SELECT id, email, name, diet, allergens, city, address, lat, lng, default_budget FROM users WHERE id = $1`,
    [userId]
  );
  if (!rows[0]) return null;
  return rows[0] as UserProfile;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : typeof req.query.token === "string"
      ? req.query.token.trim()
      : "";

  if (!token) {
    return res.status(401).json({ error: "Missing Bearer token" });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET) as { sub: string };
    const user = await getUserById(payload.sub);
    if (!user) return res.status(401).json({ error: "Invalid user token" });
    (req as any).user = user;
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

export async function createEvalTokenHandler(req: Request, res: Response) {
  try {
    const {
      diet = "veg",
      allergens = [],
      city = "Bengaluru",
      budget = 500,
      address,
    } = req.body || {};

    const validDiets: Diet[] = ["veg", "jain", "eggetarian", "nonveg"];
    if (!validDiets.includes(diet)) {
      return res.status(400).json({ error: `Invalid diet: ${diet}` });
    }

    const userId = `eval_${crypto.randomUUID()}`;
    const coords = getCityCoords(city);
    const defaultAddress = address || `MG Road, ${city}`;
    const passwordHash = await bcrypt.hash(crypto.randomUUID(), 6);

    await pool.query(
      `INSERT INTO users (id, email, password_hash, name, diet, allergens, city, address, lat, lng, default_budget, is_eval)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, TRUE)`,
      [
        userId,
        `${userId}@eval.twiggy.local`,
        passwordHash,
        "Eval User",
        diet,
        JSON.stringify(Array.isArray(allergens) ? allergens : []),
        city,
        defaultAddress,
        coords.lat,
        coords.lng,
        Number(budget) || 500,
      ]
    );

    const token = signUserToken(userId);
    return res.json({ token });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}

export async function signupHandler(req: Request, res: Response) {
  try {
    const { email, password, name = "Twiggy User", diet = "veg", allergens = [], city = "Bengaluru", address, default_budget = 500 } = req.body;
    if (!email || !password) return res.status(400).json({ error: "email and password required" });

    const id = `usr_${crypto.randomUUID()}`;
    const coords = getCityCoords(city);
    const hash = await bcrypt.hash(password, 10);

    await pool.query(
      `INSERT INTO users (id, email, password_hash, name, diet, allergens, city, address, lat, lng, default_budget)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11)`,
      [id, email.toLowerCase(), hash, name, diet, JSON.stringify(allergens), city, address || `City Center, ${city}`, coords.lat, coords.lng, default_budget]
    );

    const user = await getUserById(id);
    return res.status(201).json({ token: signUserToken(id), user });
  } catch (err: any) {
    if (err.code === "23505") return res.status(409).json({ error: "Email already exists" });
    return res.status(500).json({ error: err.message });
  }
}

export async function loginHandler(req: Request, res: Response) {
  const { email, password } = req.body;
  const { rows } = await pool.query(`SELECT * FROM users WHERE email = $1`, [String(email || "").toLowerCase()]);
  const row = rows[0];
  if (!row || !(await bcrypt.compare(String(password || ""), row.password_hash))) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  const user = await getUserById(row.id);
  return res.json({ token: signUserToken(row.id), user });
}

export async function updateProfileHandler(req: Request, res: Response) {
  const user = (req as any).user as UserProfile;
  const { diet, allergens, city, address, default_budget } = req.body;
  const nextCity = city ?? user.city;
  const coords = city && city !== user.city ? getCityCoords(city) : { lat: user.lat, lng: user.lng };

  await pool.query(
    `UPDATE users SET diet=$1, allergens=$2::jsonb, city=$3, address=$4, lat=$5, lng=$6, default_budget=$7 WHERE id=$8`,
    [
      diet ?? user.diet,
      JSON.stringify(allergens ?? user.allergens),
      nextCity,
      address ?? user.address,
      coords.lat,
      coords.lng,
      default_budget ?? user.default_budget,
      user.id,
    ]
  );
  return res.json({ user: await getUserById(user.id) });
}