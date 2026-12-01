# Candle Mind

Candle Mind is a live Binance Spot market scanner. It lists every active Spot pair quoted in USDT, shows its current price and its 1-hour SMA(50) and SMA(200), and lets you search and sort the results.

The site only uses public market data. It does not connect to a Binance account or place trades.

## Market data

- USDT-quoted Spot pairs come from Binance exchange metadata and are included when their status is `TRADING` and Spot trading is allowed.
- Prices refresh every 30 seconds.
- Each SMA is calculated from closing prices of completed 1-hour candles. A value remains blank until enough candles are available.
- Hourly averages are fetched in a paced background queue. After a cold start, they fill in progressively while the server continues serving prices and the dashboard.
- Binance public endpoints are tried in sequence for connection and server errors. HTTP 429/418 responses stop host fallback and pause all requests for Binance's `Retry-After` period.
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

## Free hosting on Render

The Render Blueprint in `render.yaml` uses the Free web service plan. It serves the React app and Express API from one public `onrender.com` URL. The free service sleeps after 15 minutes without traffic and can take about a minute to wake. The background SMA scan pauses while the service is asleep and fills in progressively after it wakes.

To publish it, connect `md-sazzadul/candle-mind` on the `main` branch to Render and create or sync a Blueprint from `render.yaml`. Render will build the client, start the API, and serve both from the same URL. The configured `/api/health` endpoint is used for health checks. New commits to the configured branch deploy automatically.

The free Render workspace includes 5 GB of monthly outbound bandwidth shared across its services. If the workspace exceeds that amount, Render may bill the account when a payment method is attached, or suspend free services when no payment method is attached. Monitor usage in Render and review its [free service limits](https://render.com/docs/free) and [bandwidth rules](https://render.com/docs/outbound-bandwidth). Free hosting does not guarantee always-warm availability. The dashboard shows delayed-data status and keeps the last received browser snapshot during a brief connection interruption.

## Configuration

`BINANCE_MARKET_DATA_URL` can select the first public Binance market-data host. The service has additional public endpoints as fallbacks. `MONGODB_URI` is optional; when configured, MongoDB stores the latest price snapshot to improve recovery after a server restart. The website starts and serves market data without MongoDB.

Do not put private Binance credentials in this project. None are needed for this read-only dashboard.
