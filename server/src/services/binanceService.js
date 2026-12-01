const SYMBOL_CACHE_TTL_MS = 5 * 60 * 1_000;
const REQUEST_SPACING_MS = 1_000;
const DEFAULT_RATE_LIMIT_DELAY_MS = 5_000;
const DEFAULT_IP_BAN_DELAY_MS = 60 * 60 * 1_000;
const RATE_LIMIT_SAFETY_BUFFER_MS = 60_000;
const MARKET_STREAM_URL = process.env.BINANCE_MARKET_DATA_WS_URL?.trim() ||
  "wss://data-stream.binance.vision/ws";
const MARKET_STREAM_LIMIT = 1_024;
const MARKET_STREAM_RECONNECT_DELAY_MS = 10_000;
const MARKET_STREAM_ROTATE_MS = 23 * 60 * 60 * 1_000;

let cachedSymbols = null;
let symbolsFetchedAt = 0;
let symbolsRequest = null;
let nextRequestAt = 0;
let rateLimitCooldownUntil = 0;
let rateLimitStatus = null;
let streamGeneration = 0;
let streamSymbolsKey = "";
let streamSocket = null;
let streamReconnectTimer = null;
let streamRotationTimer = null;
let marketStreamConnected = false;
let marketStreamLastMessageAt = 0;
let marketStreamHandlers = null;

export function getRateLimitCooldownRemainingMs() {
  return Math.max(0, rateLimitCooldownUntil - Date.now());
}

export function getMarketStreamStatus() {
  return {
    connected: marketStreamConnected,
    lastMessageAt: marketStreamLastMessageAt || null,
  };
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

function clearMarketStreamTimers() {
  clearTimeout(streamReconnectTimer);
  clearTimeout(streamRotationTimer);
  streamReconnectTimer = null;
  streamRotationTimer = null;
}

export function startBinanceMarketStream(markets, handlers) {
  const symbols = [...new Set(markets.map(({ symbol }) => symbol.toLowerCase()))].sort();
  const symbolsKey = symbols.join(",");
  if (symbolsKey === streamSymbolsKey && (streamSocket || streamReconnectTimer)) return;

  streamGeneration += 1;
  const generation = streamGeneration;
  streamSymbolsKey = symbolsKey;
  marketStreamHandlers = handlers;
  marketStreamConnected = false;
  clearMarketStreamTimers();
  streamSocket?.close();
  streamSocket = null;

  const subscriptions = ["!miniTicker@arr", ...symbols.map((symbol) => `${symbol}@kline_1h`)];
  if (subscriptions.length > MARKET_STREAM_LIMIT) {
    console.error(
      `Binance market stream needs ${subscriptions.length} subscriptions; the connection limit is ${MARKET_STREAM_LIMIT}.`,
    );
    return;
  }

  const connect = () => {
    if (generation !== streamGeneration) return;

    let socket;
    try {
      socket = new WebSocket(MARKET_STREAM_URL);
    } catch (error) {
      console.warn("Could not open the Binance market stream:", error.message);
      streamReconnectTimer = setTimeout(connect, MARKET_STREAM_RECONNECT_DELAY_MS);
      streamReconnectTimer.unref?.();
      return;
    }

    streamSocket = socket;
    socket.addEventListener("open", () => {
      if (generation !== streamGeneration || socket !== streamSocket) return;
      socket.send(JSON.stringify({ method: "SUBSCRIBE", params: subscriptions, id: 1 }));
      marketStreamConnected = true;
      marketStreamLastMessageAt = Date.now();
      console.info(`Connected to Binance market stream for ${symbols.length} USDT pairs.`);
      streamRotationTimer = setTimeout(() => socket.close(), MARKET_STREAM_ROTATE_MS);
      streamRotationTimer.unref?.();
    });

    socket.addEventListener("message", (event) => {
      if (generation !== streamGeneration || socket !== streamSocket) return;
      marketStreamLastMessageAt = Date.now();

      try {
        const payload = JSON.parse(String(event.data));
        if (Array.isArray(payload)) {
          const updates = payload
            .filter((ticker) => ticker.e === "24hrMiniTicker" && ticker.s && ticker.c)
            .map((ticker) => ({ symbol: ticker.s, price: ticker.c }));
          if (updates.length) marketStreamHandlers?.onPrices?.(updates);
          return;
        }

        if (payload.e === "kline" && payload.k?.x) {
          marketStreamHandlers?.onClosedCandle?.({
            symbol: payload.s,
            candleOpenTime: Number(payload.k.t),
            close: Number(payload.k.c),
          });
        } else if (payload.e === "serverShutdown") {
          socket.close();
        } else if (payload.code) {
          console.warn("Binance market stream rejected a message:", payload.msg || payload.code);
        }
      } catch (error) {
        console.warn("Could not read a Binance market stream message:", error.message);
      }
    });

    socket.addEventListener("error", () => {
      if (generation === streamGeneration && socket === streamSocket) socket.close();
    });

    socket.addEventListener("close", () => {
      if (generation !== streamGeneration || socket !== streamSocket) return;
      marketStreamConnected = false;
      streamSocket = null;
      clearTimeout(streamRotationTimer);
      streamRotationTimer = null;
      console.warn("Binance market stream disconnected; reconnecting shortly.");
      streamReconnectTimer = setTimeout(connect, MARKET_STREAM_RECONNECT_DELAY_MS);
      streamReconnectTimer.unref?.();
    });
  };

  connect();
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
  const candlesClosed = latest200.map((candle) => ({
    candleOpenTime: Number(candle[0]),
    close: Number(candle[4]),
  }));

  function averageClose(period) {
    if (latest200.length < period) return null;
    const closes = latest200.slice(-period).map((candle) => Number(candle[4]));
    if (closes.some((close) => !Number.isFinite(close))) return null;
    return closes.reduce((sum, close) => sum + close, 0) / period;
  }

  return {
    candleOpenTime: latest200.length ? Number(latest200.at(-1)[0]) : null,
    candles: candlesClosed,
    sma50: averageClose(50),
    sma200: averageClose(200),
  };
}
