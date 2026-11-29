import { Router } from "express";
import { readSavedSnapshot, saveSnapshot } from "../db/connection.js";
import { fetchMarketSnapshot } from "../services/binanceService.js";

export const marketRouter = Router();

const REFRESH_INTERVAL_MS = 30_000;
let currentSnapshot = null;
let refreshRequest = null;

export async function restoreMarketCache() {
  currentSnapshot = await readSavedSnapshot();
}

async function getCurrentSnapshot() {
  const ageMs = currentSnapshot ? Date.now() - new Date(currentSnapshot.updatedAt).getTime() : Infinity;
  if (currentSnapshot && ageMs < REFRESH_INTERVAL_MS) {
    return { ...currentSnapshot, stale: false };
  }

  if (!refreshRequest) {
    refreshRequest = fetchMarketSnapshot()
      .then(async (freshSnapshot) => {
        currentSnapshot = freshSnapshot;
        try {
          await saveSnapshot(freshSnapshot);
        } catch (error) {
          console.error("Could not save the latest market snapshot to MongoDB:", error.message);
        }
        return { ...freshSnapshot, stale: false };
      })
      .finally(() => {
        refreshRequest = null;
      });
  }

  try {
    return await refreshRequest;
  } catch (error) {
    if (currentSnapshot) {
      return {
        ...currentSnapshot,
        stale: true,
        message: "Binance could not be reached. Showing the last available prices.",
      };
    }
    throw error;
  }
}

marketRouter.get("/markets", async (_request, response) => {
  try {
    const snapshot = await getCurrentSnapshot();
    response.json({ ...snapshot, refreshIntervalMs: REFRESH_INTERVAL_MS });
  } catch (error) {
    console.error("Market refresh failed:", error.message);
    response.status(503).json({
      message: "Could not load Binance market data. Please try again shortly.",
    });
  }
});
