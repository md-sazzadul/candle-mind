import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const REFRESH_INTERVAL_MS = 30_000;
const CACHE_KEY = "candle-mind-market-snapshot-v4";
const APPROACHING_CROSS_GAP_PERCENT = 1;
const TOP_MARKET_LIMIT = 100;
const PAGE_SIZE = 10;

function readCachedSnapshot() {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    return cached ? JSON.parse(cached) : null;
  } catch {
    return null;
  }
}

function formatPrice(value) {
  if (value == null || value === "") return "—";
  const price = Number(value);
  if (!Number.isFinite(price)) return "—";

  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 10,
  }).format(price);
}

function formatVolume(value) {
  const volume = Number(value);
  if (!Number.isFinite(volume)) return "—";

  return new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(volume);
}

function formatTime(value) {
  if (!value) return "Waiting for market data";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Waiting for market data";

  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

function ArrowIcon({ direction = "up" }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {direction === "up" ? (
        <path d="M4 13.5 8.1 9.4l2.7 2.7L16 6.9M11.8 6.9H16v4.2" />
      ) : (
        <path d="m4 6.5 4.1 4.1 2.7-2.7 5.2 5.2m-4.2 0H16V8.9" />
      )}
    </svg>
  );
}

function RefreshIcon({ spinning = false }) {
  return (
    <svg className={spinning ? "refresh-icon is-spinning" : "refresh-icon"} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M16.5 9.2a6.6 6.6 0 0 0-11.2-4L4 6.5M3.5 10.8a6.6 6.6 0 0 0 11.2 4L16 13.5" />
      <path d="M4 3.8v2.8h2.8m9.2 9.6v-2.8h-2.8" />
    </svg>
  );
}

function MetricCard({ label, value, detail, tone = "neutral" }) {
  return (
    <article className={`metric-card metric-${tone}`}>
      <div className="metric-topline">
        <span className="metric-label">{label}</span>
        <span className="metric-mark" aria-hidden="true" />
      </div>
      <div className="metric-value">{value}</div>
      <div className="metric-detail">{detail}</div>
    </article>
  );
}

function SortButton({ label, name, sort, onSort }) {
  const active = sort.key === name;
  return (
    <button
      className={`sort-button${active ? " is-active" : ""}`}
      type="button"
      onClick={() => onSort(name)}
      aria-label={`Sort by ${label}${active ? `, ${sort.direction === "asc" ? "ascending" : "descending"}` : ""}`}
      aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
    >
      {label}
      <span className="sort-chevron" aria-hidden="true">{active ? (sort.direction === "asc" ? "↑" : "↓") : "↕"}</span>
    </button>
  );
}

function App() {
  const [snapshot, setSnapshot] = useState(readCachedSnapshot);
  const [status, setStatus] = useState(() => (readCachedSnapshot() ? "connecting" : "loading"));
  const [errorMessage, setErrorMessage] = useState("");
  const [query, setQuery] = useState("");
  const [smaFilter, setSmaFilter] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [sort, setSort] = useState({ key: "quoteVolume", direction: "desc" });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const inFlight = useRef(false);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const refreshMarkets = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsRefreshing(true);

    try {
      const response = await fetch("/api/markets", { headers: { accept: "application/json" } });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message || "Market data is temporarily unavailable.");

      setSnapshot(payload);
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
      } catch {
        // The live view still works when browser storage is unavailable.
      }
      setStatus(payload.stale ? "delayed" : "live");
      setErrorMessage(payload.stale ? payload.message || "Showing the last available market data." : "");
    } catch (error) {
      setStatus(snapshotRef.current ? "delayed" : "error");
      setErrorMessage(error.message || "Could not reach the market-data service.");
    } finally {
      inFlight.current = false;
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refreshMarkets();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshMarkets();
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [refreshMarkets]);

  const markets = snapshot?.markets ?? [];
  const indicators = snapshot?.indicators ?? {};
  const rankedMarkets = useMemo(() => [...markets]
    .filter((market) => market.quoteAsset === "USDT")
    .sort((left, right) => {
      const leftVolume = Number(left.quoteVolume);
      const rightVolume = Number(right.quoteVolume);
      const volumeOrder = (Number.isFinite(rightVolume) ? rightVolume : 0) -
        (Number.isFinite(leftVolume) ? leftVolume : 0);
      return volumeOrder || left.symbol.localeCompare(right.symbol);
    })
    .slice(0, TOP_MARKET_LIMIT)
    .map((market, index) => ({ ...market, rank: index + 1 })), [markets]);

  const visibleMarkets = useMemo(() => {
    const normalizedQuery = query.trim().toUpperCase();
    const filtered = rankedMarkets.filter((market) => {
      const matchesSearch = !normalizedQuery ||
        market.symbol.includes(normalizedQuery) ||
        market.baseAsset?.includes(normalizedQuery);
      const rawSma50 = indicators[market.symbol]?.sma50;
      const rawSma200 = indicators[market.symbol]?.sma200;
      const sma50 = Number(rawSma50);
      const sma200 = Number(rawSma200);
      const hasBothAverages = rawSma50 != null && rawSma50 !== "" &&
        rawSma200 != null && rawSma200 !== "" &&
        Number.isFinite(sma50) && Number.isFinite(sma200);
      const gapPercent = hasBothAverages && sma200 !== 0
        ? Math.abs((sma50 - sma200) / sma200) * 100
        : Infinity;
      const matchesSma = smaFilter === "all" || (hasBothAverages && (
        smaFilter === "above" ? sma50 > sma200
          : smaFilter === "below" ? sma50 < sma200
            : smaFilter === "approachingGolden" ? sma50 < sma200 && gapPercent <= APPROACHING_CROSS_GAP_PERCENT
              : sma50 > sma200 && gapPercent <= APPROACHING_CROSS_GAP_PERCENT
      ));
      return matchesSearch && matchesSma;
    });

    return filtered.sort((left, right) => {
      const leftValue = sort.key === "symbol" ? left.symbol : sort.key === "price" || sort.key === "quoteVolume"
        ? left[sort.key]
        : indicators[left.symbol]?.[sort.key];
      const rightValue = sort.key === "symbol" ? right.symbol : sort.key === "price" || sort.key === "quoteVolume"
        ? right[sort.key]
        : indicators[right.symbol]?.[sort.key];
      const a = sort.key === "symbol" ? leftValue : Number(leftValue);
      const b = sort.key === "symbol" ? rightValue : Number(rightValue);
      const aMissing = sort.key !== "symbol" && (leftValue == null || leftValue === "" || !Number.isFinite(a));
      const bMissing = sort.key !== "symbol" && (rightValue == null || rightValue === "" || !Number.isFinite(b));
      if (aMissing !== bMissing) return aMissing ? 1 : -1;
      const comparison = sort.key === "symbol" ? a.localeCompare(b) : (a - b || left.symbol.localeCompare(right.symbol));
      return sort.direction === "asc" ? comparison : -comparison;
    });
  }, [rankedMarkets, indicators, query, smaFilter, sort]);

  useEffect(() => {
    setCurrentPage(1);
  }, [query, smaFilter, sort]);

  const pageCount = Math.max(1, Math.ceil(visibleMarkets.length / PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, pageCount);
  const pageMarkets = visibleMarkets.slice(
    (safeCurrentPage - 1) * PAGE_SIZE,
    safeCurrentPage * PAGE_SIZE,
  );
  const firstVisibleRank = visibleMarkets.length ? (safeCurrentPage - 1) * PAGE_SIZE + 1 : 0;
  const lastVisibleRank = Math.min(safeCurrentPage * PAGE_SIZE, visibleMarkets.length);

  const toggleSort = (key) => setSort((current) => ({
    key,
    direction: current.key === key && current.direction === "asc" ? "desc" : "asc",
  }));

  const marketCount = rankedMarkets.length;
  const smaReadyCount = rankedMarkets.reduce((count, market) => {
    const sma = indicators[market.symbol];
    return sma?.sma50 != null && sma.sma200 != null ? count + 1 : count;
  }, 0);
  const aboveSma200 = rankedMarkets.reduce((count, market) => {
    const rawSma200 = indicators[market.symbol]?.sma200;
    if (rawSma200 == null || rawSma200 === "") return count;
    const sma200 = Number(rawSma200);
    return Number.isFinite(sma200) && Number(market.price) > sma200 ? count + 1 : count;
  }, 0);

  const connectionCopy = status === "live"
    ? "Live market feed"
    : status === "connecting"
      ? "Connecting"
      : status === "loading"
        ? "Loading markets"
        : "Feed delayed";

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Candle Mind home">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path d="M7 23V14h5v9m4 0V7h5v16m4 0v-6h3v6M5 26h22" />
            </svg>
          </span>
          <span className="brand-name">candle<span>mind</span></span>
        </a>
        <div className="topbar-meta">
          <span className={`connection-pill connection-${status}`}>
            <span className="connection-dot" />
            {connectionCopy}
          </span>
          <span className="topbar-divider" aria-hidden="true" />
          <span className="exchange-label"><span className="exchange-symbol">B</span> Binance Spot</span>
        </div>
      </header>

      <main id="top" className="main-content">
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span /> MARKET SCANNER <span className="eyebrow-tag">1H</span></div>
            <h1>Every market.<br /><span>One clear signal.</span></h1>
            <p>Track the 100 highest-volume active Binance Spot pairs quoted in USDT, with hourly SMA(50) and SMA(200).</p>
          </div>
          <div className="hero-side">
            <div className="feed-card">
              <div className="feed-card-icon" aria-hidden="true"><RefreshIcon spinning={isRefreshing} /></div>
              <div>
                <span className="feed-card-label">LAST MARKET UPDATE</span>
                <strong>{formatTime(snapshot?.updatedAt)}</strong>
                <span className="feed-card-note">Auto refresh · every 30 seconds</span>
              </div>
              <button className="refresh-button" type="button" onClick={() => void refreshMarkets()} disabled={isRefreshing} aria-label="Refresh market data">
                <RefreshIcon spinning={isRefreshing} />
              </button>
            </div>
            <div className="hero-caption"><span className="live-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span> PUBLIC MARKET DATA <span>·</span> READ ONLY</div>
          </div>
        </section>

        <section className="metrics-grid" aria-label="Market overview">
          <MetricCard label="TOP USDT PAIRS" value={marketCount ? marketCount.toLocaleString() : "—"} detail="Ranked by 24h quote volume" tone="accent" />
          <MetricCard label="ABOVE SMA(200)" value={marketCount ? aboveSma200.toLocaleString() : "—"} detail="Price above long-term average" tone="up" />
          <MetricCard label="HOURLY SMAS READY" value={marketCount ? `${smaReadyCount.toLocaleString()} / ${marketCount.toLocaleString()}` : "—"} detail={snapshot?.indicatorLoading ? "Building top-pair averages" : "Based on completed 1h candles"} tone="neutral" />
          <MetricCard label="QUOTE ASSET" value="USDT" detail="All prices shown in Tether" tone="neutral" />
        </section>

        <section className="market-panel" aria-labelledby="market-title">
          <div className="panel-header">
            <div className="panel-heading">
              <div className="panel-title-row"><span className="panel-title-mark" aria-hidden="true"><span /><span /><span /></span><h2 id="market-title">Spot pairs</h2></div>
              <p>Top 100 by 24h USDT volume · SMAs use completed 1-hour candle closes.</p>
            </div>
            <div className="market-controls">
              <div className="sma-filters" role="group" aria-label="Filter by SMA comparison">
                <button
                  className={`sma-filter-button${smaFilter === "above" ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={smaFilter === "above"}
                  onClick={() => setSmaFilter((current) => current === "above" ? "all" : "above")}
                >
                  SMA(50) &gt; SMA(200)
                </button>
                <button
                  className={`sma-filter-button${smaFilter === "below" ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={smaFilter === "below"}
                  onClick={() => setSmaFilter((current) => current === "below" ? "all" : "below")}
                >
                  SMA(50) &lt; SMA(200)
                </button>
                <button
                  className={`sma-filter-button${smaFilter === "approachingGolden" ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={smaFilter === "approachingGolden"}
                  onClick={() => setSmaFilter((current) => current === "approachingGolden" ? "all" : "approachingGolden")}
                >
                  Near Golden Cross
                </button>
                <button
                  className={`sma-filter-button${smaFilter === "approachingDeath" ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={smaFilter === "approachingDeath"}
                  onClick={() => setSmaFilter((current) => current === "approachingDeath" ? "all" : "approachingDeath")}
                >
                  Near Death Cross
                </button>
              </div>
              <label className="search-box">
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="8.8" cy="8.8" r="5.8" /><path d="m13.2 13.2 4 4" /></svg>
                <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search markets" aria-label="Search trading pairs" />
                {query && <button type="button" onClick={() => setQuery("")} aria-label="Clear search">×</button>}
              </label>
            </div>
          </div>

          {errorMessage && (
            <div className={`status-banner ${status === "error" ? "is-error" : "is-warning"}`} role="status">
              <span className="status-banner-mark">{status === "error" ? "!" : "i"}</span>
              <span>{errorMessage}</span>
              {status === "error" && <button type="button" onClick={() => void refreshMarkets()}>Try again</button>}
            </div>
          )}

          <div className="table-toolbar">
            <span className="result-count"><strong>{visibleMarkets.length.toLocaleString()}</strong> of {marketCount.toLocaleString()} ranked pairs</span>
            {snapshot?.indicatorLoading && <span className="scan-progress"><span />Calculating SMAs for {snapshot.indicatorPendingCount.toLocaleString()} pairs</span>}
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col" className="rank-column">RANK</th>
                  <th scope="col" className="market-column"><SortButton label="MARKET" name="symbol" sort={sort} onSort={toggleSort} /></th>
                  <th scope="col" className="numeric-column"><SortButton label="LAST PRICE" name="price" sort={sort} onSort={toggleSort} /></th>
                  <th scope="col" className="volume-column"><SortButton label="24H VOLUME" name="quoteVolume" sort={sort} onSort={toggleSort} /></th>
                  <th scope="col" className="numeric-column"><SortButton label="SMA (50) · 1H" name="sma50" sort={sort} onSort={toggleSort} /></th>
                  <th scope="col" className="numeric-column"><SortButton label="SMA (200) · 1H" name="sma200" sort={sort} onSort={toggleSort} /></th>
                  <th scope="col" className="trend-column">PRICE VS SMA (200)</th>
                </tr>
              </thead>
              <tbody>
                {status === "loading" && !snapshot ? (
                  <tr><td className="table-message" colSpan="7"><span className="loading-spinner" /> Loading live Spot markets…</td></tr>
                ) : pageMarkets.length ? pageMarkets.map((market) => {
                  const sma = indicators[market.symbol];
                  const sma200 = sma?.sma200 == null ? NaN : Number(sma.sma200);
                  const price = Number(market.price);
                  const trend = Number.isFinite(sma200) ? (price >= sma200 ? "above" : "below") : "pending";
                  return (
                    <tr key={market.symbol}>
                      <td className="rank-cell">#{String(market.rank).padStart(2, "0")}</td>
                      <td className="market-cell">
                        <span className="coin-avatar">{market.baseAsset?.slice(0, 1) || "•"}</span>
                        <span className="market-name"><strong>{market.baseAsset}<span>/</span>{market.quoteAsset}</strong><small>{market.symbol}</small></span>
                      </td>
                      <td className="numeric-cell price-cell">{formatPrice(market.price)} <span>{market.quoteAsset}</span></td>
                      <td className="numeric-cell volume-cell" title={`${formatPrice(market.quoteVolume)} USDT`}>{formatVolume(market.quoteVolume)} <span>USDT</span></td>
                      <td className="numeric-cell sma-cell">{formatPrice(sma?.sma50)}</td>
                      <td className="numeric-cell sma-cell">{formatPrice(sma?.sma200)}</td>
                      <td className="trend-cell">
                        {trend === "pending" ? <span className="trend-badge trend-pending"><span />Calculating</span> : (
                          <span className={`trend-badge trend-${trend}`}><ArrowIcon direction={trend === "above" ? "up" : "down"} />{trend === "above" ? "Above" : "Below"}</span>
                        )}
                      </td>
                    </tr>
                  );
                }) : (
                  <tr><td className="table-message" colSpan="7">{!snapshot
                    ? "Market data is not available yet."
                    : query
                      ? "No top-100 pairs match your search."
                      : smaFilter !== "all"
                        ? "No top-100 pairs match this SMA filter."
                        : "No ranked USDT pairs are available."}</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {pageCount > 1 && (
            <nav className="pagination-bar" aria-label="Market table pages">
              <button type="button" onClick={() => setCurrentPage(safeCurrentPage - 1)} disabled={safeCurrentPage === 1}>
                Previous
              </button>
              <div className="pagination-pages">
                {Array.from({ length: pageCount }, (_, index) => index + 1).map((page) => (
                  <button
                    key={page}
                    type="button"
                    className={page === safeCurrentPage ? "is-current" : ""}
                    aria-current={page === safeCurrentPage ? "page" : undefined}
                    aria-label={`Page ${page}`}
                    onClick={() => setCurrentPage(page)}
                  >
                    {page}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setCurrentPage(safeCurrentPage + 1)} disabled={safeCurrentPage === pageCount}>
                Next
              </button>
            </nav>
          )}

          <div className="panel-footer">
            <span>Showing {firstVisibleRank}–{lastVisibleRank} of {visibleMarkets.length} matching pairs · Top 100</span>
            <span className="source-note"><span /> Source: Binance public Spot market data</span>
          </div>
        </section>

        <footer className="page-footer">
          <span>Market data for research and development.</span>
          <span>Hourly averages use completed candles <i /> No trades are placed</span>
        </footer>
      </main>
    </div>
  );
}

export default App;
