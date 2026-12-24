import fs from "fs";
import path from "path";
import { pool } from "./client";

async function seed() {
  const schemaPath = path.join(process.cwd(), "src/db/schema.sql");
  const schema = fs.readFileSync(schemaPath, "utf8");
  await pool.query(schema);

  const restPath = path.join(process.cwd(), "data/restaurants.json");
  const dishPath = path.join(process.cwd(), "data/dishes.json");
  if (!fs.existsSync(restPath) || !fs.existsSync(dishPath)) {
    throw new Error("Missing data/restaurants.json or data/dishes.json. Copy dataset files into data/ first.");
  }

  const restaurants = JSON.parse(fs.readFileSync(restPath, "utf8"));
  const dishes = JSON.parse(fs.readFileSync(dishPath, "utf8"));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    for (const r of restaurants) {
      await client.query(
        `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           name=EXCLUDED.name, city=EXCLUDED.city, cuisine=EXCLUDED.cuisine,
           description=EXCLUDED.description, lat=EXCLUDED.lat, lng=EXCLUDED.lng,
           rating=EXCLUDED.rating, open_hours=EXCLUDED.open_hours, is_open=EXCLUDED.is_open,
           price_band=EXCLUDED.price_band`,
        [r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band]
      );
    }

    for (const d of dishes) {
      await client.query(
        `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
         ON CONFLICT (id) DO UPDATE SET
           name=EXCLUDED.name, veg_type=EXCLUDED.veg_type, jain_friendly=EXCLUDED.jain_friendly,
           spice_level=EXCLUDED.spice_level, allergens=EXCLUDED.allergens,
           price=EXCLUDED.price, prep_minutes=EXCLUDED.prep_minutes, rating=EXCLUDED.rating`,
        [d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, JSON.stringify(d.allergens ?? []), d.price, d.prep_minutes, d.rating]
      );
    }

    await client.query("COMMIT");
    console.log(`Seeded ${restaurants.length} restaurants and ${dishes.length} dishes.`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((e) => {
  console.error(e);
  process.exit(1);
});