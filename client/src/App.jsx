import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const REFRESH_INTERVAL_MS = 30_000;

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none">
        <path d="M8 23V13h5v10M19 23V8h5v15" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M6 26h20" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="8.8" cy="8.8" r="5.8" stroke="currentColor" strokeWidth="1.6" />
      <path d="m13.2 13.2 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function InstallIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M10 3.2v8.2m0 0 3.2-3.2M10 11.4 6.8 8.2M4.1 13.6v2.1c0 .7.5 1.2 1.2 1.2h9.4c.7 0 1.2-.5 1.2-1.2v-2.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function formatPrice(price) {
  if (price == null || price === "") return "—";
  const value = Number(price);
  if (!Number.isFinite(value)) return "—";

  return value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 20,
  });
}

function formatTime(value) {
  if (!value) return "—";

  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

function App() {
  const [snapshot, setSnapshot] = useState(null);
  const [status, setStatus] = useState("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [query, setQuery] = useState("");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);
  const snapshotRef = useRef(null);
  const isAppleMobile = typeof navigator !== "undefined" &&
    (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

  const refreshMarkets = useCallback(async (isInitialLoad = false) => {
    if (isInitialLoad) setStatus("loading");
    setIsRefreshing(true);

    try {
      const response = await fetch("/api/markets");
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.message || "Market data is temporarily unavailable.");
      }

      snapshotRef.current = payload;
      setSnapshot(payload);
      setStatus(payload.stale ? "stale" : "ready");
      setErrorMessage(payload.stale ? payload.message || "Using the last available prices." : "");
    } catch (error) {
      setStatus(snapshotRef.current ? "stale" : "error");
      setErrorMessage(error.message || "Could not reach the market-data service.");
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refreshMarkets(true);
    const timer = window.setInterval(() => {
      void refreshMarkets(false);
    }, REFRESH_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [refreshMarkets]);

  useEffect(() => {
    const displayMode = window.matchMedia("(display-mode: standalone)");
    const updateInstalledState = () => {
      setIsInstalled(displayMode.matches || navigator.standalone === true);
    };
    const captureInstallPrompt = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const markInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
      setShowInstallHelp(false);
    };

    updateInstalledState();
    window.addEventListener("beforeinstallprompt", captureInstallPrompt);
    window.addEventListener("appinstalled", markInstalled);
    displayMode.addEventListener?.("change", updateInstalledState);

    return () => {
      window.removeEventListener("beforeinstallprompt", captureInstallPrompt);
      window.removeEventListener("appinstalled", markInstalled);
      displayMode.removeEventListener?.("change", updateInstalledState);
    };
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) {
      setShowInstallHelp((isOpen) => !isOpen);
      return;
    }

    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") setIsInstalled(true);
      setInstallPrompt(null);
    } catch {
      setShowInstallHelp(true);
    }
  };

  const visibleMarkets = useMemo(() => {
    const normalizedQuery = query.trim().toUpperCase();
    const markets = snapshot?.markets ?? [];
    if (!normalizedQuery) return markets;
    return markets.filter((market) => market.symbol.includes(normalizedQuery));
  }, [query, snapshot]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Candle Mind home">
          <BrandMark />
          <span className="brand-name">candle<span>mind</span></span>
        </a>

        <div className="topbar-right">
          {!isInstalled && (
            <div className="install-control">
              <button
                className="install-button"
                type="button"
                onClick={handleInstall}
                aria-label="Install Candle Mind"
                aria-expanded={showInstallHelp}
                aria-controls="install-help"
              >
                <InstallIcon />
                <span>Install</span>
              </button>
              {showInstallHelp && (
                <div className="install-help" id="install-help" role="status">
                  <button
                    className="install-help-close"
                    type="button"
                    onClick={() => setShowInstallHelp(false)}
                    aria-label="Close installation instructions"
                  >
                    ×
                  </button>
                  <strong>Install Candle Mind</strong>
                  <p>
                    {isAppleMobile
                      ? "In Safari, tap Share → Add to Home Screen, turn on Open as Web App, then tap Add."
                      : "Open your browser menu and choose Install app or Add to Home screen."}
                  </p>
                </div>
              )}
            </div>
          )}
          <div className={`connection-pill ${status === "ready" ? "is-live" : ""}`}>
            <span className="connection-dot" />
            <span>{status === "ready" ? "Market data live" : status === "loading" ? "Connecting" : "Data delayed"}</span>
          </div>
          <span className="topbar-divider" aria-hidden="true" />
          <span className="exchange-label"><span className="binance-mark">B</span> Binance Spot</span>
        </div>
      </header>

      <main id="top" className="main-content">
        <section className="page-heading">
          <div>
            <div className="eyebrow"><span className="eyebrow-line" /> MARKET OVERVIEW</div>
            <h1>Spot markets<span className="heading-period">.</span></h1>
            <p className="page-description">A clear view of every active Binance Spot pair quoted in USDT.</p>
          </div>

          <div className="refresh-indicator" aria-live="polite">
            <span className={`refresh-icon ${isRefreshing ? "is-spinning" : ""}`} aria-hidden="true">
              <svg viewBox="0 0 20 20" fill="none">
                <path d="M16.5 9.2a6.6 6.6 0 0 0-11.2-4L4 6.5M3.5 10.8a6.6 6.6 0 0 0 11.2 4L16 13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M4 3.8v2.8h2.8m9.2 9.6v-2.8h-2.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span>Updates every 30 seconds</span>
          </div>
        </section>

        <section className="summary-grid" aria-label="Market summary">
          <article className="summary-card market-count-card">
            <div className="summary-label">ACTIVE USDT PAIRS</div>
            <div className="summary-value">{snapshot ? snapshot.markets.length.toLocaleString() : "—"}</div>
            <div className="summary-footnote"><span className="mini-live-dot" /> Binance Spot markets</div>
          </article>
          <article className="summary-card">
            <div className="summary-label">QUOTE ASSET</div>
            <div className="summary-value quote-value"><span className="usdt-token">₮</span> USDT</div>
            <div className="summary-footnote">All prices shown in Tether</div>
          </article>
          <article className="summary-card update-card">
            <div className="summary-label">LAST UPDATE</div>
            <div className="summary-value update-value">{formatTime(snapshot?.updatedAt)}</div>
            <div className="summary-footnote">{status === "stale" ? "Waiting for a fresh response" : "Your local time"}</div>
          </article>
        </section>

        <section className="market-panel" aria-labelledby="market-table-title">
          <div className="panel-topline">
            <div className="panel-title-group">
              <div className="panel-title-row">
                <span className="panel-icon" aria-hidden="true">
                  <svg viewBox="0 0 20 20" fill="none">
                    <path d="M3 16.5V9.7h3.6v6.8M8.2 16.5V4.5h3.6v12M13.4 16.5v-9h3.6v9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <h2 id="market-table-title">All markets</h2>
              </div>
              <p className="panel-subtitle">
                Live prices and completed-candle 1-hour SMAs for active USDT pairs
                {snapshot?.indicatorLoading
                  ? ` · Loading averages for ${snapshot.indicatorPendingCount.toLocaleString()} pairs`
                  : ""}
              </p>
            </div>

            <label className="search-box">
              <SearchIcon />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search a pair"
                aria-label="Search trading pairs"
              />
            </label>
          </div>

          {errorMessage && (
            <div className={`status-banner ${status === "error" ? "is-error" : "is-warning"}`} role="status">
              <span className="status-banner-icon">{status === "error" ? "!" : "i"}</span>
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">TRADING PAIR</th>
                  <th scope="col">LAST PRICE <span className="th-unit">/ USDT</span></th>
                  <th scope="col" className="time-column">TIME UPDATED</th>
                </tr>
              </thead>
              <tbody>
                {status === "loading" && !snapshot ? (
                  <tr><td className="table-message" colSpan="3"><span className="loading-spinner" /> Connecting to Binance market data…</td></tr>
                ) : visibleMarkets.length > 0 ? visibleMarkets.map((market) => (
                  <tr key={market.symbol}>
                    <td>
                      <span className="pair-cell">
                        <span className="pair-icon">{market.baseAsset?.slice(0, 1) || market.symbol.slice(0, 1)}</span>
                        <span className="pair-details">
                          <span className="pair-heading">
                            <span className="pair-symbol">{market.baseAsset || market.symbol.replace(/USDT$/, "")}</span>
                            <span className="pair-quote">/ USDT</span>
                          </span>
                          <span className="pair-indicators" aria-label="1-hour simple moving averages">
                            <span className="indicator-value"><span>SMA(50)</span> {formatPrice(snapshot.indicators?.[market.symbol]?.sma50)}</span>
                            <span className="indicator-value"><span>SMA(200)</span> {formatPrice(snapshot.indicators?.[market.symbol]?.sma200)}</span>
                            <span className="indicator-timeframe">1h</span>
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="price-cell">{formatPrice(market.price)} <span>USDT</span></td>
                    <td className="time-cell">{formatTime(snapshot.updatedAt)}</td>
                  </tr>
                )) : (
                  <tr>
                    <td className="table-message" colSpan="3">
                      {snapshot ? "No pairs match your search." : "Market data could not be loaded."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="panel-footer">
            <span>{query ? `${visibleMarkets.length.toLocaleString()} matching pairs` : `${visibleMarkets.length.toLocaleString()} pairs`}</span>
            <span className="source-note"><span className="source-dot" /> Prices and hourly candles via Binance public market data</span>
          </div>
        </section>

        <footer className="page-footer">
          <span>Market data for research and development.</span>
          <span>Public prices only · No trades are placed</span>
        </footer>
      </main>
    </div>
  );
}

export default App;
