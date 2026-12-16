import { createServer } from "node:http";
import { createApp } from "./app.js";
import { createDatabase } from "./db.js";
import { createPostgresDatabase } from "./postgres.js";

const isDevelopment = process.argv.includes("--dev");
const database = process.env.DATABASE_URL
  ? createPostgresDatabase()
  : createDatabase();
const app = createApp(database, { serveStatic: !isDevelopment });
const port = Number(process.env.PORT) || 3001;
const server = createServer(app);

server.listen(port, "0.0.0.0", () => {
  console.info(`Tiwkann API listening on http://localhost:${port}`);
});

function shutdown() {
  server.close(async () => {
    await database.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
