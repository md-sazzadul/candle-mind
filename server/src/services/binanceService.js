const SYMBOL_CACHE_TTL_MS = 5 * 60 * 1_000;
const REQUEST_SPACING_MS = 180;
const DEFAULT_RATE_LIMIT_DELAY_MS = 5_000;
const DEFAULT_IP_BAN_DELAY_MS = 60 * 60 * 1_000;
const RATE_LIMIT_SAFETY_BUFFER_MS = 60_000;

let cachedSymbols = null;
let symbolsFetchedAt = 0;
let symbolsRequest = null;
let nextRequestAt = 0;
let rateLimitCooldownUntil = 0;
let rateLimitStatus = null;

export function getRateLimitCooldownRemainingMs() {
  return Math.max(0, rateLimitCooldownUntil - Date.now());
}

function makeRateLimitError() {
  const retryAfterMs = getRateLimitCooldownRemainingMs();
  const error = new Error(
    `Binance returned HTTP ${rateLimitStatus}; requests are paused for ${Math.ceil(retryAfterMs / 1_000)} more seconds.`,
  );
  error.rateLimited = true;
  error.retryAfterMs = retryAfterMs;
  return error;
}

function getBaseUrls() {
  const configuredUrl = process.env.BINANCE_MARKET_DATA_URL?.trim();
  const publicUrls = [
    "https://data-api.binance.vision",
    "https://api.binance.com",
    "https://api1.binance.com",
  ];

  return [...new Set([configuredUrl, ...publicUrls]
    .filter(Boolean)
    .map((url) => url.replace(/\/$/, "")))];
}

async function getJson(path) {
  const failures = [];

  for (const baseUrl of getBaseUrls()) {
    try {
      await waitForRequestSlot();
      const response = await fetch(`${baseUrl}${path}`, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });

      if (response.status === 429 || response.status === 418) {
        const retryAfter = response.headers.get("retry-after")?.trim();
        const retryAfterSeconds = retryAfter ? Number(retryAfter) : NaN;
        const retryAfterDate = retryAfter ? Date.parse(retryAfter) : NaN;
        const headerDelayMs = Number.isFinite(retryAfterSeconds)
          ? retryAfterSeconds * 1_000
          : Number.isFinite(retryAfterDate)
            ? retryAfterDate - Date.now()
            : response.status === 418 ? DEFAULT_IP_BAN_DELAY_MS : DEFAULT_RATE_LIMIT_DELAY_MS;
        const cooldownMs = Math.max(1_000, headerDelayMs) + RATE_LIMIT_SAFETY_BUFFER_MS;
        const cooldownWasActive = rateLimitCooldownUntil > Date.now();
        rateLimitCooldownUntil = Math.max(rateLimitCooldownUntil, Date.now() + cooldownMs);
        rateLimitStatus = response.status;
        if (!cooldownWasActive) console.warn(makeRateLimitError().message);
        throw makeRateLimitError();
      }

      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      if (error.rateLimited) throw error;
      failures.push(`${baseUrl.replace(/^https?:\/\//, "")}: ${error.message}`);
    }
  }

  throw new Error(`All Binance market-data endpoints failed (${failures.join("; ")}).`);
}

async function waitForRequestSlot() {
  if (getRateLimitCooldownRemainingMs() > 0) throw makeRateLimitError();

  const now = Date.now();
  const startsAt = Math.max(now, nextRequestAt);
  nextRequestAt = startsAt + REQUEST_SPACING_MS;
  const delay = startsAt - now;
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  if (getRateLimitCooldownRemainingMs() > 0) throw makeRateLimitError();
}

function isTradableSpotSymbol(symbol) {
  const hasSpotPermission = typeof symbol.isSpotTradingAllowed === "boolean"
    ? symbol.isSpotTradingAllowed
    : symbol.permissions?.includes("SPOT") ||
      symbol.permissionSets?.some((permissionSet) => permissionSet.includes("SPOT"));

  return symbol.status === "TRADING" && symbol.quoteAsset === "USDT" && hasSpotPermission;
}

async function loadEligibleSymbols() {
  if (cachedSymbols && Date.now() - symbolsFetchedAt < SYMBOL_CACHE_TTL_MS) {
    return cachedSymbols;
  }

  if (!symbolsRequest) {
    symbolsRequest = getJson("/api/v3/exchangeInfo")
      .then((exchangeInfo) => {
        cachedSymbols = exchangeInfo.symbols
          .filter(isTradableSpotSymbol)
          .map(({ symbol, baseAsset, quoteAsset }) => ({ symbol, baseAsset, quoteAsset }))
          .sort((left, right) => left.symbol.localeCompare(right.symbol));
        symbolsFetchedAt = Date.now();
        return cachedSymbols;
      })
      .finally(() => {
        symbolsRequest = null;
      });
  }

  return symbolsRequest;
}

export async function fetchMarketSnapshot() {
  const [eligibleSymbols, allPrices] = await Promise.all([
    loadEligibleSymbols(),
    getJson("/api/v3/ticker/price"),
  ]);

  const priceBySymbol = new Map(allPrices.map(({ symbol, price }) => [symbol, price]));
  const markets = eligibleSymbols
    .filter(({ symbol }) => priceBySymbol.has(symbol))
    .map(({ symbol, baseAsset, quoteAsset }) => ({
      symbol,
      baseAsset,
      quoteAsset,
      price: priceBySymbol.get(symbol),
    }));

  return {
    updatedAt: new Date(),
    markets,
    quoteAssets: [...new Set(markets.map(({ quoteAsset }) => quoteAsset))].sort(),
  };
}

export async function fetchHourlySma(symbol) {
  const candles = await getJson(
    `/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=1h&limit=201`,
  );
  const now = Date.now();
  const closedCandles = candles.filter((candle) => Number(candle[6]) < now);
  const latest200 = closedCandles.slice(-200);

  function averageClose(period) {
    if (latest200.length < period) return null;
    const closes = latest200.slice(-period).map((candle) => Number(candle[4]));
    if (closes.some((close) => !Number.isFinite(close))) return null;
    return closes.reduce((sum, close) => sum + close, 0) / period;
  }

  return {
    candleOpenTime: latest200.length ? Number(latest200.at(-1)[0]) : null,
    sma50: averageClose(50),
    sma200: averageClose(200),
  };
}
