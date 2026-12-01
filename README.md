# Candle Mind

Candle Mind is a zero-cost-first Binance Spot market dashboard built with the MERN stack. Version 2 shows active USDT spot pairs, their latest prices, and their 1-hour SMA(50) and SMA(200) values. Market prices refresh every 30 seconds; hourly averages use completed candles and refresh once per hour.

This version only reads public market data. It calculates simple moving averages from the closing prices of completed 1-hour candles. An average stays unavailable until Binance has enough candles for that pair. It does not connect to a personal Binance account or place orders.

## What is included

- A React dashboard that lists active Binance Spot pairs quoted in USDT.
- An Express API that gets public market data from Binance, falls back across public endpoints, refreshes its shared price cache at most once every 30 seconds, and caches hourly moving averages for each pair.
- An optional MongoDB snapshot so the latest view can survive an API restart. The app works without MongoDB in local memory-only mode.
- A pair search box, last-update time, loading/error states, and a responsive layout.

## How the data flows

```text
Binance public Spot API (prices, metadata, hourly candles)
        │
        ▼
Express API ─── optional MongoDB snapshot
        │
        ▼
React page (asks for fresh data every 30 seconds)
```

The server combines Binance's exchange information with its all-symbol price endpoint. It keeps pairs whose status is `TRADING`, whose quote asset is `USDT`, and whose metadata allows Spot trading. The timestamp is when this app received the snapshot; Binance's all-symbol price response does not include a separate timestamp for each pair.

The API details are documented by Binance: [public Spot REST API](https://github.com/binance/binance-spot-api-docs/blob/master/rest-api.md) and [market-data-only URLs](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md).

## Requirements

- Node.js 22.12 or newer
- npm (installed with Node.js)
- Internet access to fetch dependencies and public Binance market data
- MongoDB is optional for version 1

Check the installed versions:

```powershell
node --version
npm --version
```

## Run locally

1. Open a terminal in the project folder.
2. Install the project dependencies:

   ```powershell
   npm install
   ```

3. Make a local environment file. MongoDB can be left blank for the first run:

   ```powershell
   Copy-Item .env.example .env
   ```

4. Start the API and React development server together:

   ```powershell
   npm run dev
   ```

5. Open [http://localhost:5173](http://localhost:5173). The API health page is at [http://localhost:5000/api/health](http://localhost:5000/api/health).

The React development server forwards `/api` requests to Express. In production, Express can serve the built React files from `client/dist`.

## Deploy it for free

The root `render.yaml` describes a single Node web service that serves both the built React app and the Express API. It selects Render's free plan, Singapore region, health check, and automatic deploys from `main`. No database or secret is required for version 1.

1. Sign in to Render and choose **New → Blueprint**.
2. Connect GitHub if asked, then select `md-sazzadul/candle-mind` and branch `main`.
3. Review the `candle-mind` web service. Keep the plan at **Free** and leave `MONGODB_URI` unset.
4. Choose **Apply** or **Deploy**. Render reads `render.yaml`, builds with `npm ci --include=dev && npm run build`, and starts with `npm start`.
5. When the deploy succeeds, open the `*.onrender.com` URL shown on the service page. Its `/api/health` path should return a small JSON status response.

Render provides a free HTTPS URL, which is required for installing a PWA outside localhost. Free web services sleep after 15 minutes without inbound traffic and can take about a minute to wake, so this is suitable for a demo dashboard, not a dependable always-on trading process. Check [Render's current free-service limits](https://render.com/docs/free) before deployment.

## Install it on a phone

Candle Mind is a Progressive Web App (PWA): it opens from the live website and can be added to a phone's home screen without an app-store listing. The app shell and icons are cached for offline launch; market prices still need an internet connection.

- **Android:** open the live URL in Chrome or another supported browser, tap **Install** in the page (or use the browser menu and choose **Install app** / **Add to Home screen**), then confirm.
- **iPhone or iPad:** open the live URL in Safari, tap **Share → Add to Home Screen**, turn on **Open as Web App**, then tap **Add**. The page's **Install** button shows these steps because iOS uses this browser menu flow.

The PWA manifest defines the name, standalone display mode, and 192 px / 512 px icons. A service worker caches the static interface and deliberately leaves `/api` market responses uncached. See [Chrome's PWA installation guidance](https://developer.chrome.com/docs/modern-web-guidance/guides/pwa/install-web-app).

## Optional MongoDB setup

MongoDB is included because the planned system may later save indicator settings, watchlists, and signal history. The current market table itself does not need a database.

To keep this part free, you can create a MongoDB Atlas free cluster (M0) and paste its connection string into `.env`. MongoDB's [free-cluster guide](https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/) explains the setup:

```dotenv
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-host>/candle-mind?retryWrites=true&w=majority
```

In Atlas, create a database user, allow your development machine's IP address, and replace the placeholders in the connection string. Do not commit `.env`. If `MONGODB_URI` is blank, the server logs that it is using the in-memory cache and continues to work.

## GitHub

Initialize the local repository and make the first commit:

```powershell
git init -b main
git add .
git commit -m "Build initial Binance market dashboard"
```

Then create an empty GitHub repository and connect it (replace the URL with the new repository URL):

```powershell
git remote add origin https://github.com/<your-account>/candle-mind.git
git push -u origin main
```

Do not select GitHub options that add a README, license, or `.gitignore` during repository creation; this project already contains those files.

## Keeping it at $0

- Local development does not require a paid service or a Binance API key.
- Binance's public market-data endpoints are used only for read-only prices and market metadata.
- MongoDB Atlas M0 is optional and has a free tier; leaving the connection string empty avoids a hosted database altogether.
- Hosting free tiers have limits and can sleep when unused. For example, Render says its free web services spin down after 15 minutes without inbound traffic and take about a minute to wake. A sleeping service is fine for a demo dashboard, but it is not a reliable always-on scheduler for future automated trading.
- Check the current provider limits before deployment; free-tier rules can change. [Render free-service limitations](https://render.com/docs/free)
- Keep API keys and other credentials out of source control. This first version needs no Binance account credentials.

## Planned development path

1. Version 1: live Binance USDT spot-pair dashboard.
2. Version 2: 1-hour SMA(50) and SMA(200) values beneath each pair (current scope).
3. Add saved indicator settings and watchlists; MongoDB can store them.
4. Add paper-trading or backtesting before considering any real order placement.
5. Only if explicitly needed, design read-only account access and then a separately protected trading integration. Keep real trading keys disabled until the strategy and risk rules have been reviewed.

The next decisions for future signal work are: which rules to apply to the indicators and whether signals should only display or also send alerts.
