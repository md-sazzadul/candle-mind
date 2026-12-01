import { Router } from "express";
import { readSavedSnapshot, saveSnapshot } from "../db/connection.js";
import {
  fetchHourlySma,
  fetchMarketSnapshot,
  getMarketStreamStatus,
  getRateLimitCooldownRemainingMs,
  startBinanceMarketStream,
} from "../services/binanceService.js";

export const marketRouter = Router();

const REFRESH_INTERVAL_MS = 30_000;
const REST_FALLBACK_AFTER_MS = 60_000;
const HOUR_MS = 60 * 60 * 1_000;
const INDICATOR_CONCURRENCY = 4;
const INDICATOR_RETRY_DELAY_MS = 5 * 60 * 1_000;
let currentSnapshot = null;
let refreshRequest = null;
let indicatorRefreshRequest = null;
let marketRefreshTimer = null;
const hourlyIndicators = new Map();
const indicatorRetryAt = new Map();

function createRateLimitError(retryAfterMs) {
  const error = new Error(
    `Binance rate limit is active. Retrying in about ${Math.ceil(retryAfterMs / 1_000)} seconds.`,
  );
  error.rateLimited = true;
  error.retryAfterMs = retryAfterMs;
  return error;
}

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
  const now = Date.now();
  const ageMs = currentSnapshot ? now - new Date(currentSnapshot.updatedAt).getTime() : Infinity;
  const streamStatus = getMarketStreamStatus();
  const streamIsFresh = streamStatus.connected &&
    streamStatus.lastMessageAt && now - streamStatus.lastMessageAt < REST_FALLBACK_AFTER_MS;
  if (currentSnapshot && (streamIsFresh || ageMs < REST_FALLBACK_AFTER_MS)) {
    return { ...currentSnapshot, stale: false };
  }

  const cooldownMs = getRateLimitCooldownRemainingMs();
  if (cooldownMs > 0) {
    if (currentSnapshot) {
      return {
        ...currentSnapshot,
        stale: true,
        message: "Binance has rate limited this server. Showing the last available market data.",
        retryAfterMs: cooldownMs,
      };
    }
    throw createRateLimitError(cooldownMs);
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
        message: error.rateLimited
          ? "Binance has rate limited this server. Showing the last available market data."
          : "Binance could not be reached. Showing the last available market data.",
        ...(error.rateLimited ? { retryAfterMs: error.retryAfterMs } : {}),
      };
    }
    throw error;
  }
}

function mergeHourlyCandles(symbol, candles, { backfilled = false } = {}) {
  const existing = hourlyIndicators.get(symbol);
  const existingCandles = existing?.candles ?? [];
  const candlesByOpenTime = new Map(
    existingCandles.map((candle) => [candle.candleOpenTime, candle]),
  );

  for (const candle of candles) {
    if (Number.isFinite(candle.candleOpenTime) && Number.isFinite(candle.close)) {
      candlesByOpenTime.set(candle.candleOpenTime, candle);
    }
  }

  const latestCandles = [...candlesByOpenTime.values()]
    .sort((left, right) => left.candleOpenTime - right.candleOpenTime)
    .slice(-200);
  const closes = latestCandles.map(({ close }) => close);
  const latestCandle = latestCandles.at(-1);
  const average = (period) => closes.length >= period
    ? closes.slice(-period).reduce((sum, close) => sum + close, 0) / period
    : null;

  hourlyIndicators.set(symbol, {
    candles: latestCandles,
    backfilled: Boolean(existing?.backfilled || backfilled),
    candleOpenTime: latestCandle?.candleOpenTime ?? null,
    sma50: average(50),
    sma200: average(200),
    checkedAtHour: latestCandle
      ? Math.floor((latestCandle.candleOpenTime + HOUR_MS) / HOUR_MS) * HOUR_MS
      : 0,
  });
}

function applyMarketPriceUpdates(updates) {
  if (!currentSnapshot) return;

  const priceBySymbol = new Map(updates.map(({ symbol, price }) => [symbol, price]));
  let changed = false;
  const markets = currentSnapshot.markets.map((market) => {
    const price = priceBySymbol.get(market.symbol);
    if (price === undefined || price === market.price) return market;
    changed = true;
    return { ...market, price };
  });

  if (changed) currentSnapshot = { ...currentSnapshot, updatedAt: new Date(), markets };
}

function applyClosedCandle({ symbol, candleOpenTime, close }) {
  if (!symbol || !Number.isFinite(candleOpenTime) || !Number.isFinite(close)) return;
  mergeHourlyCandles(symbol, [{ candleOpenTime, close }]);
}

function refreshHourlyIndicators(markets) {
  if (getRateLimitCooldownRemainingMs() > 0) return;

  const now = Date.now();
  const symbolsToRefresh = markets
    .map(({ symbol }) => symbol)
    .filter((symbol) => {
      const retryAt = indicatorRetryAt.get(symbol);
      return !hourlyIndicators.get(symbol)?.backfilled && (!retryAt || now >= retryAt);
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
        const indicator = await fetchHourlySma(symbol);
        mergeHourlyCandles(symbol, indicator.candles, { backfilled: true });
        indicatorRetryAt.delete(symbol);
      } catch (error) {
        if (error.rateLimited) {
          const retryAt = Date.now() + Math.max(
            error.retryAfterMs ?? 0,
            getRateLimitCooldownRemainingMs(),
          );
          indicatorRetryAt.set(symbol, Math.max(indicatorRetryAt.get(symbol) ?? 0, retryAt));
          for (let index = nextIndex; index < symbolsToRefresh.length; index += 1) {
            const pendingSymbol = symbolsToRefresh[index];
            indicatorRetryAt.set(
              pendingSymbol,
              Math.max(indicatorRetryAt.get(pendingSymbol) ?? 0, retryAt),
            );
          }
          nextIndex = symbolsToRefresh.length;
        } else {
          indicatorRetryAt.set(symbol, Date.now() + INDICATOR_RETRY_DELAY_MS);
        }
        failureCount += 1;
        firstFailure ??= error;
      }
    }
  };

  indicatorRefreshRequest = Promise.all(
    Array.from({ length: Math.min(INDICATOR_CONCURRENCY, symbolsToRefresh.length) }, () => worker()),
  ).finally(() => {
    if (failureCount && !firstFailure?.rateLimited) {
      console.warn(
        `Could not load 1-hour candles for ${failureCount} market pair(s):`,
        firstFailure?.message,
      );
    }
    indicatorRefreshRequest = null;
  });
}

function getHourlyIndicatorState(markets) {
  const indicators = {};
  let pendingCount = 0;

  for (const { symbol } of markets) {
    const cached = hourlyIndicators.get(symbol);
    if (!cached || cached.sma200 === null) pendingCount += 1;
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
      startBinanceMarketStream(snapshot.markets, {
        onPrices: applyMarketPriceUpdates,
        onClosedCandle: applyClosedCandle,
      });
      if (!snapshot.stale && getRateLimitCooldownRemainingMs() === 0) {
        refreshHourlyIndicators(snapshot.markets);
      }
    } catch (error) {
      if (!error.rateLimited) {
        console.warn("Background market refresh failed:", error.message);
      }
    }
  };

  void refresh();
  marketRefreshTimer = setInterval(() => void refresh(), 10_000);
  marketRefreshTimer.unref?.();
}

marketRouter.get("/markets", async (_request, response) => {
  try {
    const snapshot = await getCurrentSnapshot();
    if (!snapshot.stale) refreshHourlyIndicators(snapshot.markets);
    response.json({
      ...snapshot,
      ...getHourlyIndicatorState(snapshot.markets),
      refreshIntervalMs: REFRESH_INTERVAL_MS,
    });
  } catch (error) {
    if (!error.rateLimited) console.error("Market refresh failed:", error.message);
    if (error.rateLimited) {
      response.set("Retry-After", String(Math.ceil(error.retryAfterMs / 1_000)));
    }
    response.status(503).json({
      message: error.rateLimited
        ? error.message
        : "Could not load Binance market data. Please try again shortly.",
      ...(error.rateLimited ? { retryAfterMs: error.retryAfterMs } : {}),
    });
  }
});
