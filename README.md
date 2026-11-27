# Paper Desk

A self-hosted paper trading desk for learning and practicing: **stocks, ETFs, crypto and options**, plus lessons, a strategy builder, replay mode, a backtester and challenges. Everything runs on your server in one SQLite file.

## Quick start (Docker)

```bash
cp .env.example .env        # add your Finnhub and Alpaca keys (both free)
docker compose up -d --build
```

Open `http://<server-ip>:8787` and choose a password. Data lives in `./data/papertrader.db`, so back that folder up.

**Without Docker** (Node 20+): `npm ci && npm start` (it reads the env vars from your shell).

## Data sources

| Keys you set | Live quotes | Chart history | Option chains | Replay/backtests |
|---|---|---|---|---|
| none | simulated | simulated | Black–Scholes model | simulated history |
| Finnhub only | Finnhub websocket | recorded while running | model | simulated |
| Alpaca only | Alpaca (polled every 15s) | Alpaca since 2016 | **real** (indicative feed) | **real history** |
| **Finnhub + Alpaca** (recommended) | Finnhub websocket | Alpaca | **real** | **real history** |

Get Alpaca keys from a free **paper trading** account (the dashboard's "API Keys" panel). The free plan provides historical bars (excluding the last 15 minutes, which Finnhub fills in) and the *indicative* options feed, which is derived from real OPRA quotes but slightly randomized. For true OPRA quotes, upgrade Alpaca to Algo Trader Plus and set `ALPACA_OPTION_FEED=opra`.

## What's inside

**Trading**
- Market, limit, stop, stop-limit and trailing-stop orders; Day/GTC; extended hours; bracket exits (OCO)
- Long and short stocks (150% collateral), fractional shares (optional), crypto 24/7
- Options: single contracts and **multi-leg strategies** (spreads, iron condors, butterflies, straddles, calendars, collars, covered calls, cash-secured puts)
- Buying power is based on worst-case loss, so defined-risk spreads only reserve their max loss. Uncovered short calls are blocked.
- Multiple portfolios, commissions, slippage, cash deposits and withdrawals

**Learning and practice**
- **Lessons:** about 55, covering basics, 19 indicators (Bollinger, MACD, Parabolic SAR, Chaikin, RSI, ADX…), stock strategies, options and risk. Each has a *Try it* button.
- **Advanced charts:** 19 indicators with oscillator panes, volume, level and trend-line drawings, trade markers, and a live "what am I looking at" explainer for each indicator
- **Glossary tooltips:** hover any dotted label
- **Strategy builder:** 16 templates, editable legs, payoff diagram (at expiry and any day before), probability of profit, max profit/loss, breakevens, net Greeks, buying-power preview
- **Trade plans:** setup, stop and target on every entry, with size-by-risk %, reward:risk, automatic bracket, and R-multiple tracking
- **Replay:** trade any past day bar by bar (1×–60×), with blind mode, brackets, a saved session history and notes
- **Backtester:** visual rule builder (any indicator, crosses, thresholds, AND/OR), stops, targets, trailing and ATR stops, 10 presets, stats vs buy-and-hold, trades plotted on the chart
- **Challenges:** 8 structured goals (Risk Manager, Premium Collector, Replay Streak…), each in its own portfolio
- **Analytics:** win rate, profit factor, expectancy, average R, results by setup and by strategy, R distribution, drawdown, equity vs SPY
- **Alerts and push notifications:** price alerts, fills, rejections and option-expiry warnings via [ntfy](https://ntfy.sh) or a Discord/generic webhook

## Simulation rules (read once)

- Market orders fill at the last trade price plus slippage (default 2 bps). Options buy at the ask and sell at the bid.
- Stock and option orders fill only 9:30–4:00 ET on NYSE trading days (`MARKET_HOURS=always` overrides this). Combo orders fill all legs at once at the natural price, or at your net limit.
- **Options settle in cash at intrinsic value at 4:00 PM ET on expiration day.** There is no early assignment.
- Backtests act on each bar's close and fill at the next bar's open, so they can't peek ahead.
- Paper results ignore liquidity, partial fills and the psychology of real money.

## Configuration

See `.env.example`. Main variables: `FINNHUB_API_KEY`, `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY`, `ALPACA_OPTION_FEED`, `APP_PASSWORD`, `MARKET_HOURS`, `DATA_MODE`, `PORT` (8787), `COOKIE_SECURE`, `DISABLE_AUTH`.

**Reverse proxy:** the live feed is Server-Sent Events at `/api/stream`. With nginx, set `proxy_buffering off;` for that path.

## Layout

```
src/server.js      HTTP API, auth, SSE stream
src/engine.js      matching, accounting, collateral model, combos, trade plans, alerts, analytics
src/market.js      Finnhub + Alpaca + simulator, rate limiting, bar recording, synthetic history
src/alpaca.js      Alpaca bars, snapshots, option chains
src/options.js     Black–Scholes, OCC symbols, model chains
src/backtest.js    rule engine
src/challenges.js  challenge definitions and scoring
src/notify.js      ntfy / webhook push
public/            single-page UI (no build step): app, chart, builder, replay, backtest, learn, indicators
```

Education only, not financial advice.
