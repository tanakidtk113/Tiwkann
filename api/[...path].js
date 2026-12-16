import { createApp } from "../server/app.js";
import { createPostgresDatabase } from "../server/postgres.js";

const database = createPostgresDatabase();
const app = createApp(database);

export default app;
