# Candle Mind

Candle Mind is a live Binance Spot market scanner. It lists every active Spot pair quoted in USDT, shows its current price and its 1-hour SMA(50) and SMA(200), and lets you search and sort the results.

The site only uses public market data. It does not connect to a Binance account or place trades.

## Market data

- USDT-quoted Spot pairs come from Binance exchange metadata and are included when their status is `TRADING` and Spot trading is allowed.
- Prices refresh every 30 seconds.
- Each SMA is calculated from closing prices of completed 1-hour candles. A value remains blank until enough candles are available.
- Hourly averages are fetched in a paced background queue. After a cold start, they fill in progressively while the server continues serving prices and the dashboard.
- Binance public endpoints are tried in sequence, so a problem with one market-data host does not immediately stop updates.
- The browser keeps a copy of the last received snapshot for a useful view during a brief connection interruption.

## Run locally

Requirements: Node.js 22.12 or newer and npm. MongoDB is optional.

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). The API health check is available at [http://localhost:5000/api/health](http://localhost:5000/api/health).

To build and run the production app locally:

```powershell
npm run build
npm start
```

## Always-on hosting

The Render Blueprint in `render.yaml` uses Render's paid `0.5c-512mb` web service plan. Paid Render web services do not spin down from inactivity; its free plan sleeps after 15 minutes without traffic and can take about a minute to wake. Review Render's [compute plans](https://render.com/docs/compute-plans) and [free service limits](https://render.com/docs/free) before applying the Blueprint, since the paid service will be billed to the Render account.

To publish it, connect the repository to Render and create or sync a Blueprint from the repository's `render.yaml`. Render will build the client, start the API, and serve both from the same URL. The configured `/api/health` endpoint is used for health checks. New commits to the configured branch deploy automatically.

Always-on compute prevents idle sleep; it cannot guarantee uninterrupted service during provider maintenance, redeploys, or an upstream Binance outage. The dashboard shows a delayed-data status and retains the last received market snapshot when market data is temporarily unavailable.

## Configuration

`BINANCE_MARKET_DATA_URL` can select the first public Binance market-data host. The service has additional public endpoints as fallbacks. `MONGODB_URI` is optional; when configured, MongoDB stores the latest price snapshot to improve recovery after a server restart. The website starts and serves market data without MongoDB.

Do not put private Binance credentials in this project. None are needed for this read-only dashboard.
