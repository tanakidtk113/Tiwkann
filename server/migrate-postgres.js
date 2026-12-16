import { readFile } from "node:fs/promises";
import { createPostgresDatabase } from "./postgres.js";

const database = createPostgresDatabase();
const schema = await readFile(
  new URL("./schema.postgres.sql", import.meta.url),
  "utf8"
);

try {
  for (const statement of schema.split(";").map((part) => part.trim()).filter(Boolean)) {
    await database.run(statement);
  }
  console.info("PostgreSQL schema is up to date");
} finally {
  await database.close();
}
