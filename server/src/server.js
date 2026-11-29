import "dotenv/config";
import express from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectToDatabase } from "./db/connection.js";
import { marketRouter, restoreMarketCache } from "./routes/marketRoutes.js";

const app = express();
const port = Number(process.env.PORT) || 5000;
const here = path.dirname(fileURLToPath(import.meta.url));
const clientBuild = path.resolve(here, "../../client/dist");

app.disable("x-powered-by");
app.use(express.json());

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok", service: "candle-mind-api", time: new Date().toISOString() });
});

app.use("/api", marketRouter);

if (existsSync(clientBuild)) {
  app.use(express.static(clientBuild));
  app.get("*", (_request, response) => response.sendFile(path.join(clientBuild, "index.html")));
}

app.use((_request, response) => {
  response.status(404).json({ message: "Route not found." });
});

async function startServer() {
  try {
    await connectToDatabase();
    await restoreMarketCache();
    app.listen(port, () => {
      console.info(`Candle Mind API listening at http://localhost:${port}`);
    });
  } catch (error) {
    console.error("Could not start Candle Mind:", error.message);
    process.exitCode = 1;
  }
}

void startServer();
