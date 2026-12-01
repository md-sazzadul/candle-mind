import { Router } from "express";
import { readSavedSnapshot, saveSnapshot } from "../db/connection.js";
import { fetchHourlySma, fetchMarketSnapshot } from "../services/binanceService.js";

export const marketRouter = Router();

const REFRESH_INTERVAL_MS = 30_000;
const HOUR_MS = 60 * 60 * 1_000;
const INDICATOR_CONCURRENCY = 4;
const INDICATOR_REQUEST_SPACING_MS = 180;
const INDICATOR_RETRY_DELAY_MS = 5 * 60 * 1_000;
let currentSnapshot = null;
let refreshRequest = null;
let indicatorRefreshRequest = null;
let marketRefreshTimer = null;
let nextIndicatorRequestAt = 0;
const hourlyIndicators = new Map();
const indicatorFailures = new Map();

export async function restoreMarketCache() {
  const restoredSnapshot = await readSavedSnapshot();
  const savedSnapshot = restoredSnapshot && {
    ...restoredSnapshot,
    markets: restoredSnapshot.markets.filter((market) => market.quoteAsset === "USDT"),
    quoteAssets: ["USDT"],
  };
  const savedAt = savedSnapshot ? new Date(savedSnapshot.updatedAt).getTime() : 0;
  const currentAt = currentSnapshot ? new Date(currentSnapshot.updatedAt).getTime() : 0;
  if (savedSnapshot && savedAt > currentAt) currentSnapshot = savedSnapshot;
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
          console.error("Could not save the latest market snapshot:", error.message);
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
        message: "Binance could not be reached. Showing the last available market data.",
      };
    }
    throw error;
  }
}

async function waitForIndicatorSlot() {
  const now = Date.now();
  const startsAt = Math.max(now, nextIndicatorRequestAt);
  nextIndicatorRequestAt = startsAt + INDICATOR_REQUEST_SPACING_MS;
  const delay = startsAt - now;
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
}

function refreshHourlyIndicators(markets) {
  const checkedAtHour = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
  const now = Date.now();
  const symbolsToRefresh = markets
    .map(({ symbol }) => symbol)
    .filter((symbol) => {
      const cached = hourlyIndicators.get(symbol);
      const lastFailureAt = indicatorFailures.get(symbol);
      return cached?.checkedAtHour !== checkedAtHour &&
        (!lastFailureAt || now - lastFailureAt >= INDICATOR_RETRY_DELAY_MS);
    });

  if (!symbolsToRefresh.length || indicatorRefreshRequest) return;

  let nextIndex = 0;
  let failureCount = 0;
  let firstFailure = null;
  const worker = async () => {
    while (nextIndex < symbolsToRefresh.length) {
      const symbol = symbolsToRefresh[nextIndex];
      nextIndex += 1;

      try {
        await waitForIndicatorSlot();
        const indicator = await fetchHourlySma(symbol);
        hourlyIndicators.set(symbol, {
          ...indicator,
          checkedAtHour: Math.floor(Date.now() / HOUR_MS) * HOUR_MS,
        });
        indicatorFailures.delete(symbol);
      } catch (error) {
        indicatorFailures.set(symbol, Date.now());
        failureCount += 1;
        firstFailure ??= error;
      }
    }
  };

  indicatorRefreshRequest = Promise.all(
    Array.from({ length: Math.min(INDICATOR_CONCURRENCY, symbolsToRefresh.length) }, () => worker()),
  ).finally(() => {
    if (failureCount) {
      console.warn(
        `Could not load 1-hour candles for ${failureCount} market pair(s):`,
        firstFailure?.message,
      );
    }
    indicatorRefreshRequest = null;
  });
}

function getHourlyIndicatorState(markets) {
  const checkedAtHour = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
  const indicators = {};
  let pendingCount = 0;

  for (const { symbol } of markets) {
    const cached = hourlyIndicators.get(symbol);
    if (!cached || cached.checkedAtHour !== checkedAtHour) pendingCount += 1;
    if (cached) {
      indicators[symbol] = {
        candleOpenTime: cached.candleOpenTime,
        sma50: cached.sma50,
        sma200: cached.sma200,
      };
    }
  }

  return {
    indicatorTimeframe: "1h",
    indicators,
    indicatorPendingCount: pendingCount,
    indicatorLoading: pendingCount > 0 && Boolean(indicatorRefreshRequest),
  };
}

export function startMarketRefreshLoop() {
  if (marketRefreshTimer) return;

  const refresh = async () => {
    try {
      const snapshot = await getCurrentSnapshot();
      refreshHourlyIndicators(snapshot.markets);
    } catch (error) {
      console.warn("Background market refresh failed:", error.message);
    }
  };

  void refresh();
  marketRefreshTimer = setInterval(() => void refresh(), 10_000);
  marketRefreshTimer.unref?.();
}

marketRouter.get("/markets", async (_request, response) => {
  try {
    const snapshot = await getCurrentSnapshot();
    refreshHourlyIndicators(snapshot.markets);
    response.json({
      ...snapshot,
      ...getHourlyIndicatorState(snapshot.markets),
      refreshIntervalMs: REFRESH_INTERVAL_MS,
    });
  } catch (error) {
    console.error("Market refresh failed:", error.message);
    response.status(503).json({
      message: "Could not load Binance market data. Please try again shortly.",
    });
  }
});
