const SYMBOL_CACHE_TTL_MS = 5 * 60 * 1_000;

let cachedSymbols = null;
let symbolsFetchedAt = 0;
let symbolsRequest = null;

function getBaseUrl() {
  return (process.env.BINANCE_MARKET_DATA_URL || "https://data-api.binance.vision").replace(/\/$/, "");
}

async function getJson(path) {
  const response = await fetch(`${getBaseUrl()}${path}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });

  if (!response.ok) {
    throw new Error(`Binance market data returned HTTP ${response.status}.`);
  }

  return response.json();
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
