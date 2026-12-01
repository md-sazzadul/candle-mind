const SYMBOL_CACHE_TTL_MS = 5 * 60 * 1_000;

let cachedSymbols = null;
let symbolsFetchedAt = 0;
let symbolsRequest = null;

function getBaseUrls() {
  const configuredUrl = process.env.BINANCE_MARKET_DATA_URL?.trim();
  const defaultUrls = [
    "https://data-api.binance.vision",
    "https://api.binance.com",
    "https://api1.binance.com",
  ];

  return [...new Set([configuredUrl, ...defaultUrls]
    .filter(Boolean)
    .map((url) => url.replace(/\/$/, "")))];
}

async function getJson(path) {
  const failures = [];

  for (const baseUrl of getBaseUrls()) {
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      failures.push(`${baseUrl.replace(/^https?:\/\//, "")}: ${error.message}`);
    }
  }

  throw new Error(`All Binance market-data endpoints failed (${failures.join("; ")}).`);
}

function isTradableSpotSymbol(symbol) {
  const spotAllowed = typeof symbol.isSpotTradingAllowed === "boolean"
    ? symbol.isSpotTradingAllowed
    : symbol.permissions?.includes("SPOT") ||
      symbol.permissionSets?.some((permissionSet) => permissionSet.includes("SPOT"));

  return symbol.status === "TRADING" && symbol.quoteAsset === "USDT" && spotAllowed;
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
          .map(({ symbol, baseAsset }) => ({ symbol, baseAsset }))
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
    .map(({ symbol, baseAsset }) => ({
      symbol,
      baseAsset,
      price: priceBySymbol.get(symbol),
    }));

  return {
    updatedAt: new Date(),
    markets,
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

    const closeCandles = latest200.slice(-period);
    const total = closeCandles.reduce((sum, candle) => sum + Number(candle[4]), 0);
    return total / period;
  }

  return {
    candleOpenTime: latest200.length ? Number(latest200.at(-1)[0]) : null,
    sma50: averageClose(50),
    sma200: averageClose(200),
  };
}
