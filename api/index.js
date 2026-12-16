import { createApp } from "../server/app.js";
import { createPostgresDatabase } from "../server/postgres.js";

const database = createPostgresDatabase();
const app = createApp(database);

export default function handler(request, response) {
  const url = new URL(request.url, "http://localhost");
  const routeValues = url.searchParams.getAll("__api_path");

  if (url.pathname === "/api/index" && routeValues.length > 0) {
    const route = routeValues[routeValues.length - 1];
    const encodedRoute = route
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    url.pathname = encodedRoute ? `/api/${encodedRoute}` : "/api";
  }

  url.searchParams.delete("__api_path");
  request.url = `${url.pathname}${url.search}`;
  return app(request, response);
}
