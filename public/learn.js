/* Paper Desk learning content: lessons, indicator guides and glossary.
 * Written for this app. Education only — not financial advice. */
(function () {
  'use strict';
  const L = [];
  const add = (cat, id, title, summary, body, extra = {}) => L.push({ cat, id, title, summary, body, ...extra });
  const tip = (t) => `<div class="callout">${t}</div>`;
  const warn = (t) => `<div class="callout warn">${t}</div>`;

  // =====================================================================
  // START HERE
  // =====================================================================
  add('Start here', 'how-to-learn', 'How to use Paper Desk to learn', 'A practical path from zero to a tested strategy.', `
<p>Trading skill comes from three things: knowing what the tools mean, having a written plan, and reviewing what actually happened. Paper Desk is built around that loop.</p>
<ol>
<li><b>Learn a concept</b> here, then press <b>Try it</b> to see it on a live chart or in the strategy builder.</li>
<li><b>Backtest</b> the idea on years of history to see whether it ever had an edge, and how bad the losing streaks got.</li>
<li><b>Practice in Replay</b> on past days. You can do it on your own schedule, at any speed, and the future is hidden so you can't cheat.</li>
<li><b>Paper trade it live</b> with a trade plan (setup, stop, target). The app measures each result in R, which is how many units of your planned risk you made or lost.</li>
<li><b>Review</b> the Journal and Analytics weekly. Keep setups whose average R is positive and drop the rest.</li>
</ol>
${tip('A good first month: work through <i>Basics</i> and <i>Risk</i>, learn 3–4 indicators well (not 15 badly), pick one stock strategy and one options strategy, and do the <i>First Steps</i> and <i>Risk Manager</i> challenges.')}
<p>Everything here is education, not financial advice. Paper results ignore some real-world frictions (partial fills, liquidity, emotions with real money), so treat good paper results as "promising", not "proven".</p>`, { try: { type: 'route', route: 'challenges', label: 'See challenges' } });

  // =====================================================================
  // BASICS
  // =====================================================================
  add('Basics', 'market-basics', 'How a trade actually happens', 'Bid, ask, spread, market hours and why prices move.', `
<p>Every stock has two prices at any moment. The <b>bid</b> is the highest price a buyer is currently willing to pay, and the <b>ask</b> is the lowest price a seller will accept. The gap between them is the <b>spread</b>. A market order buys at the ask or sells at the bid, so you "pay the spread" every round trip.</p>
<p>Prices move because orders consume the available liquidity. If more people want to buy at the ask than there are shares offered, buyers start paying higher asks, and the price rises.</p>
<h4>Market hours (US stocks and options)</h4>
<ul><li><b>Pre-market:</b> 4:00–9:30 AM ET. Thin volume and wide spreads.</li>
<li><b>Regular session:</b> 9:30 AM–4:00 PM ET (8:30–3:00 Central). Most volume is at the open and in the last hour.</li>
<li><b>After hours:</b> 4:00–8:00 PM ET, which is when most earnings reports land.</li>
<li><b>Crypto</b> trades 24/7.</li></ul>
${tip('In Paper Desk, market orders fill at the last trade price plus a small slippage you can set. Real fills can be worse in fast markets or illiquid names.')}`);

  add('Basics', 'order-types', 'Order types explained', 'Market, limit, stop, stop-limit, trailing stop, brackets and time in force.', `
<ul>
<li><b>Market:</b> fill now at the best available price. You're guaranteed a fill but not a price.</li>
<li><b>Limit:</b> fill only at your price or better (buy at or below, sell at or above). You're guaranteed a price but not a fill.</li>
<li><b>Stop (stop-market):</b> does nothing until the price touches your stop, then becomes a market order. It's mostly used to exit a losing trade ("sell if it drops to $95"). In a fast drop it can fill well below the stop.</li>
<li><b>Stop-limit:</b> when the stop triggers, it becomes a limit order. It gives you price control, but it can fail to fill if the price gaps through your limit.</li>
<li><b>Trailing stop:</b> a stop that follows the price up by a fixed $ or % (for a long) and never moves down. It locks in gains while letting a winner run.</li>
<li><b>Bracket:</b> an entry with a take-profit limit and a stop-loss attached. When one exit fills, the other is cancelled (one-cancels-other, or OCO).</li>
</ul>
<h4>Time in force</h4>
<p><b>Day</b> orders expire at the close. <b>GTC</b> (good-'til-canceled) orders stay working until filled or cancelled. <b>Extended hours</b> lets limit orders work pre-market and after hours.</p>
${tip('Habit worth building: enter with a limit, and immediately place a stop. The bracket option in the ticket does both in one order.')}`, { try: { type: 'route', route: 'trade', label: 'Open the order ticket' } });

  add('Basics', 'long-short', 'Going long vs. going short', 'Profiting from prices rising or falling, and the risks of each.', `
<p><b>Long:</b> buy first, sell later. You profit if the price rises. Your maximum loss is what you paid (the stock can go to zero).</p>
<p><b>Short:</b> borrow shares and sell them first, then buy them back later. You profit if the price falls. Because a price can rise without limit, <b>a short's risk is theoretically unlimited</b>. Brokers require collateral (Paper Desk uses 150% of the short value) and can force you to cover.</p>
${warn('Shorts can "squeeze": when a heavily shorted stock rises, short sellers buy to cover, which pushes it higher still. Always use a stop on shorts.')}
<p>An alternative way to bet on a decline with capped risk is <b>buying a put</b> or a <b>bear put spread</b> (see Options).</p>`);

  add('Basics', 'candlesticks', 'Reading candlestick charts', 'What each candle tells you, and how to use timeframes.', `
<p>Each candle summarizes one time period (1 minute, 1 day, and so on):</p>
<ul><li>The <b>body</b> spans the open and the close. Green (or hollow) means it closed higher than it opened; red means it closed lower.</li>
<li>The <b>wicks</b> (shadows) show the high and low reached during the period.</li></ul>
<h4>Patterns worth knowing</h4>
<ul>
<li><b>Long lower wick</b> (hammer): sellers pushed price down but buyers pushed it back. This is bullish when it appears at support.</li>
<li><b>Long upper wick</b> (shooting star): buyers failed to hold the highs. This is bearish at resistance.</li>
<li><b>Engulfing:</b> a large candle whose body completely covers the previous body, showing a shift in control.</li>
<li><b>Doji:</b> the open is roughly equal to the close, showing indecision. It means more after a long run.</li>
</ul>
<h4>Timeframes</h4>
<p>Use a higher timeframe for direction and a lower one for timing. For example, check the daily trend, then enter on a 5-minute pullback. Candle patterns alone are weak signals; they matter most at a level (support/resistance) and with volume.</p>`, { try: { type: 'chart', label: 'Open a chart' } });

  add('Basics', 'support-resistance', 'Support, resistance and trends', 'The levels where buyers and sellers keep showing up.', `
<p><b>Support</b> is a price area where buying has repeatedly stopped declines. <b>Resistance</b> is where selling has repeatedly capped rallies. They work partly because many traders watch the same levels: prior highs and lows, round numbers, and gaps.</p>
<ul>
<li>Once broken, support often becomes resistance (and vice versa). This is called a "role reversal".</li>
<li>The more times a level is tested, the more significant it becomes, but each test also uses up the orders sitting there.</li>
<li>Draw levels as <i>zones</i>, not exact lines.</li></ul>
<h4>Trend structure</h4>
<p>An <b>uptrend</b> is a series of higher highs and higher lows, and a <b>downtrend</b> is lower highs and lower lows. A <b>range</b> moves sideways between support and resistance. Most strategies only work in one of these regimes, so identify it first.</p>
${tip('Use the horizontal-line tool on the Trade chart to mark levels. Your lines are saved per symbol.')}`, { try: { type: 'chart', label: 'Draw levels on a chart' } });

  add('Basics', 'volume', 'Volume: confirming price moves', 'Why the number of shares traded matters.', `
<p>Volume is how many shares changed hands in a period. It tells you how much conviction is behind a move.</p>
<ul>
<li>A breakout on <b>heavy</b> volume is more trustworthy than one on light volume.</li>
<li>A rally on shrinking volume can mean buyers are running out.</li>
<li>Volume spikes often mark capitulation (the end of a selloff) or news.</li></ul>
<p>Volume-based indicators (OBV, the Chaikin Oscillator, CMF, MFI, VWAP) try to measure whether money is flowing in or out.</p>
${tip('Paper Desk shows volume under the price chart. When Alpaca is connected, history includes full consolidated volume.')}`, { try: { type: 'chart', ind: 'obv', label: 'Show volume indicators' } });

  // =====================================================================
  // INDICATORS
  // =====================================================================
  const ind = (id, title, summary, body, indId) => add('Indicators', id, title, summary, body, { indicator: indId, try: { type: 'chart', ind: indId, label: `Add ${title.split(' (')[0]} to a chart` } });

  ind('ind-moving-averages', 'Moving averages (SMA & EMA)', 'The most-used trend tool: a smoothed line of recent prices.', `
<p>A <b>simple moving average (SMA)</b> is the average close over the last N bars. An <b>exponential moving average (EMA)</b> weights recent bars more heavily, so it reacts faster.</p>
<h4>How traders use them</h4>
<ul>
<li><b>Trend filter:</b> price above a rising 50- or 200-day SMA indicates an uptrend. Many traders only buy above the 200-day.</li>
<li><b>Dynamic support:</b> in strong trends, pullbacks often stop near the 20 EMA or the 50 SMA.</li>
<li><b>Crossovers:</b> a fast MA crossing above a slow MA is bullish. The 50 crossing above the 200 is the "golden cross"; crossing below is the "death cross".</li></ul>
<h4>Common settings</h4>
<p>9 or 20 EMA (short-term), 50 SMA (medium), 200 SMA (long-term).</p>
${warn('Moving averages lag by design. In a sideways market, crossovers whipsaw you in and out with small losses. Pair them with a trend-strength tool like ADX.')}`, 'sma');

  ind('ind-vwap', 'VWAP (Volume-Weighted Average Price)', 'The intraday "fair price" that institutions benchmark against.', `
<p>VWAP is the average price paid for every share traded today, weighted by volume. It resets each session, so it's only meaningful on intraday charts (1–15 minute).</p>
<ul>
<li>Price above VWAP means buyers have been in control today; below means sellers.</li>
<li>Day traders often buy pullbacks to VWAP in an uptrend and short rallies into VWAP in a downtrend.</li>
<li>Large funds measure execution quality against VWAP, so it acts as a magnet and a reaction level.</li></ul>
${tip('Try VWAP on a 1D or 5D chart. On daily bars it isn\'t meaningful.')}`, 'vwap');

  ind('ind-bollinger', 'Bollinger Bands', 'A moving average with bands that widen and narrow with volatility.', `
<p>Bollinger Bands plot a 20-period SMA (the middle band) with an upper and lower band <b>2 standard deviations</b> away. Because standard deviation measures volatility, the bands widen when the market gets wild and pinch together when it's quiet. Statistically, most closes (very roughly 85–95%) land inside the bands.</p>
<h4>How to read them</h4>
<ul>
<li><b>The squeeze:</b> very narrow bands mean volatility is compressed, and a big move often follows. Watch for a close outside the band to show the direction.</li>
<li><b>Mean reversion (ranges):</b> in a sideways market, a touch of the lower band plus a bullish candle can be a buy back toward the middle band.</li>
<li><b>Walking the band (trends):</b> in a strong uptrend, price can hug the upper band for days. A touch of the upper band is <i>not</i> automatically a sell signal.</li>
<li><b>%B</b> tells you where price sits: 1 = at the upper band, 0 = at the lower band.</li></ul>
${warn('The classic mistake is shorting every upper-band touch during a trend. Check the trend (moving averages, ADX) first.')}`, 'bb');

  ind('ind-keltner', 'Keltner Channels', 'Volatility bands built from ATR instead of standard deviation.', `
<p>Keltner Channels are an EMA (typically 20) with bands at ± a multiple (typically 2×) of the <b>Average True Range</b>. They're smoother than Bollinger Bands because ATR reacts more gradually.</p>
<ul><li>A close outside the channel signals momentum, and trend followers use it as a breakout trigger.</li>
<li><b>TTM-style squeeze:</b> when Bollinger Bands contract <i>inside</i> the Keltner Channels, volatility is unusually low. Add both indicators to see this.</li></ul>`, 'keltner');

  ind('ind-donchian', 'Donchian Channels', 'Highest high and lowest low of the last N bars: pure breakout levels.', `
<p>The upper line is the highest high of the previous N bars (often 20), and the lower line is the lowest low. A close above the upper line means price just made a new N-bar high.</p>
<p>This is the basis of the famous <b>Turtle Trading</b> rules: buy a 20-day breakout and exit on a 10-day low. Donchian breakouts catch every big trend, but they also produce many false breakouts, so position sizing and stops do the heavy lifting.</p>`, 'donchian');

  ind('ind-psar', 'Parabolic SAR', 'Trailing dots that flip sides when the trend reverses.', `
<p>SAR stands for "Stop And Reverse". It plots dots below price in an uptrend and above price in a downtrend. Each bar, the dot moves toward price, and it moves <i>faster</i> the longer the trend continues (the "acceleration factor" starts at 0.02 and grows by 0.02 per new extreme, up to 0.20). When price touches the dot, the trend is considered reversed and the dots flip to the other side.</p>
<h4>How traders use it</h4>
<ul>
<li><b>As a trailing stop:</b> hold a long while the dots are below price and exit when they flip above. This is its best use.</li>
<li><b>As a trend signal:</b> dots below means bullish, dots above means bearish.</li></ul>
${warn('In choppy, sideways markets the dots flip constantly and every flip is a small loss. Combine SAR with a trend filter like ADX above 25 or price above the 50 SMA.')}`, 'psar');

  ind('ind-ichimoku', 'Ichimoku Cloud', 'An all-in-one trend system: direction, momentum and support in one view.', `
<p>Ichimoku has five parts. This app shows four:</p>
<ul><li><b>Tenkan-sen</b> (9-period midpoint): fast trend line.</li>
<li><b>Kijun-sen</b> (26-period midpoint): slower baseline, often support in trends.</li>
<li><b>Senkou Span A/B:</b> together they form the "cloud". Price above the cloud is bullish, below is bearish, and inside is no-trade.</li></ul>
<p>Common signals are a Tenkan/Kijun cross in the direction of the cloud and a breakout through the cloud. It works best on daily charts of trending assets.</p>`, 'ichimoku');

  ind('ind-rsi', 'RSI (Relative Strength Index)', 'Momentum from 0 to 100: is the move stretched?', `
<p>RSI compares the size of recent up-moves to recent down-moves (default 14 bars) and scales the result from 0 to 100.</p>
<ul>
<li><b>Above 70</b> is "overbought" and <b>below 30</b> is "oversold". These mean the move is stretched, <i>not</i> that it must reverse.</li>
<li><b>Trend regimes:</b> in uptrends RSI tends to stay between 40 and 80, and in downtrends between 20 and 60. RSI holding above 40 on pullbacks confirms an uptrend.</li>
<li><b>Divergence:</b> price makes a new high but RSI makes a lower high, so momentum is fading. This is an early warning, not an entry signal.</li>
<li><b>Short-period RSI(2)</b> below 10 in a stock above its 200-day average is a well-known mean-reversion setup. Try it in the backtester.</li></ul>
${warn('"RSI is over 70, so short it" loses money in strong trends. Overbought can stay overbought for weeks.')}`, 'rsi');

  ind('ind-macd', 'MACD', 'Trend and momentum from the gap between two EMAs.', `
<p>MACD (Moving Average Convergence Divergence) has three parts:</p>
<ul><li><b>MACD line</b> = 12 EMA − 26 EMA. It's positive when the short-term average is above the long-term one.</li>
<li><b>Signal line</b> = 9 EMA of the MACD line.</li>
<li><b>Histogram</b> = MACD − signal. It shows whether momentum is accelerating or slowing.</li></ul>
<h4>Signals</h4>
<ul><li><b>Signal-line cross:</b> MACD crossing above the signal is bullish and below is bearish. These are frequent and noisy.</li>
<li><b>Zero-line cross:</b> MACD crossing above zero means the 12 EMA has crossed above the 26 EMA, a slower trend confirmation.</li>
<li><b>Histogram shrinking</b> while price still rises means momentum is fading.</li>
<li><b>Divergence</b> works the same way as with RSI.</li></ul>
${tip('Signal-line crosses that happen <i>above</i> zero in an uptrend are higher quality than crosses below zero.')}`, 'macd');

  ind('ind-stochastic', 'Stochastic Oscillator', 'Where today\'s close sits within the recent high-low range.', `
<p>%K = (close − lowest low) ÷ (highest high − lowest low) over 14 bars, scaled 0–100 and smoothed. %D is a 3-period average of %K.</p>
<ul><li>Above 80 is overbought and below 20 is oversold. It's more sensitive than RSI.</li>
<li><b>%K crossing %D</b> inside the oversold zone, in the direction of the bigger trend, is the classic entry.</li>
<li>It works best in ranges. In trends it pins at the extremes.</li></ul>`, 'stoch');

  ind('ind-williams', 'Williams %R', 'A fast momentum oscillator from −100 to 0.', `
<p>Williams %R is the inverse of the stochastic: where the close sits relative to the 14-bar high. Readings above −20 are overbought and below −80 are oversold. It's very fast, so it's useful for timing pullback entries inside an established trend ("buy when %R dips below −80 while above the 50 SMA").</p>`, 'willr');

  ind('ind-cci', 'CCI (Commodity Channel Index)', 'How far price has strayed from its average, in volatility units.', `
<p>CCI measures the distance of the typical price from its 20-period average, divided by the mean deviation. Around 70–80% of readings fall between −100 and +100.</p>
<ul><li><b>Above +100:</b> strong upside momentum. Trend traders treat it as the start of a move, not an overbought sell.</li>
<li><b>Below −100:</b> strong downside momentum.</li>
<li>Crosses back through ±100 are used as exit or reversal signals.</li></ul>`, 'cci');

  ind('ind-adx', 'ADX & DMI', 'Measures trend STRENGTH (not direction): should you even use a trend strategy?', `
<p>The DMI has three lines:</p>
<ul><li><b>+DI</b>: strength of up-moves. <b>−DI</b>: strength of down-moves. When +DI is above −DI, bulls have the edge.</li>
<li><b>ADX</b>: how strong the trend is, regardless of direction. Below 20 means no trend (a range), above 25 means trending, and above 40 means a very strong trend.</li></ul>
<h4>Why it matters</h4>
<p>ADX tells you which <i>kind</i> of strategy to use. When ADX is low, use mean-reversion tools (Bollinger touches, RSI extremes). When ADX is high and rising, use trend tools (moving averages, SAR, breakouts). This one filter fixes many whipsaw problems.</p>`, 'adx');

  ind('ind-atr', 'ATR (Average True Range)', 'Average bar size: the key to setting stops and sizing positions.', `
<p>True range is the largest of: high − low, |high − prior close|, and |low − prior close| (so gaps count). ATR is its 14-period Wilder average, expressed in dollars.</p>
<ul><li><b>Stops:</b> placing a stop 1.5–3 ATR away keeps normal noise from stopping you out. A $2 stop on a stock with a $6 ATR is just a coin flip.</li>
<li><b>Position sizing:</b> risk the same dollars per trade. Size = dollar risk ÷ (ATR × multiple). Volatile stocks get fewer shares.</li>
<li><b>Targets:</b> expecting a 10-ATR move in one day is unrealistic.</li></ul>
${tip('The backtester has an "ATR stop" option, and the position sizer in the ticket accepts any stop price.')}`, 'atr');

  ind('ind-mfi', 'MFI (Money Flow Index)', 'RSI that also weighs volume.', `
<p>MFI uses typical price × volume to measure buying versus selling pressure on a 0–100 scale. Above 80 is overbought and below 20 is oversold. Because volume is included, a divergence between MFI and price (price up, MFI down) can flag a move that isn't backed by real money.</p>`, 'mfi');

  ind('ind-obv', 'OBV (On-Balance Volume)', 'A running total of volume: up days add, down days subtract.', `
<p>OBV adds the day's volume when the close is up and subtracts it when the close is down. The absolute number is meaningless; the <b>slope</b> is what matters.</p>
<ul><li>OBV rising while price moves sideways suggests accumulation, which often precedes a breakout.</li>
<li>Price making new highs while OBV doesn't is a bearish divergence.</li></ul>`, 'obv');

  ind('ind-chaikin', 'Chaikin Oscillator', 'Momentum of the Accumulation/Distribution line.', `
<p>The Chaikin Oscillator is built in two steps:</p>
<ol><li><b>Accumulation/Distribution (A/D) line:</b> for each bar, the <i>money-flow multiplier</i> = [(close − low) − (high − close)] ÷ (high − low). It's +1 when the bar closes at its high and −1 when it closes at its low. Multiply it by volume and add it to a running total. Bars that close near the high on big volume mean "accumulation" (buying); bars closing near the low mean "distribution" (selling).</li>
<li><b>Chaikin Oscillator</b> = 3-period EMA of A/D − 10-period EMA of A/D. Like MACD, but applied to money flow instead of price.</li></ol>
<h4>Reading it</h4>
<ul><li>Crossing above zero means buying pressure is accelerating, and crossing below zero means selling pressure is accelerating.</li>
<li>Divergence with price is its most valued signal: price makes a lower low while the oscillator makes a higher low, meaning sellers are losing steam.</li>
<li>Use it to confirm a breakout or trend signal from a price-based tool, not as a standalone trigger.</li></ul>`, 'chaikin');

  ind('ind-cmf', 'CMF (Chaikin Money Flow)', 'Average money flow over 20 bars, from −1 to +1.', `
<p>CMF sums the money-flow volume (the same multiplier as the A/D line) over 20 bars and divides by total volume. Above 0 means net buying pressure and below 0 means net selling. Sustained readings above +0.1 or below −0.1 are considered significant. It's a quick way to check whether a rally has real volume behind it.</p>`, 'cmf');

  add('Indicators', 'ind-combining', 'Combining indicators without fooling yourself', 'Use one tool per job: trend, timing, volume, risk.', `
<p>Five momentum oscillators all saying "oversold" is <b>one</b> signal, not five, because they're all calculated from the same prices. Build a toolkit where each piece answers a different question:</p>
<table class="simple"><tr><th>Job</th><th>Pick one</th></tr>
<tr><td>What's the trend / regime?</td><td>200 SMA, 50 SMA, ADX, Ichimoku cloud</td></tr>
<tr><td>When do I enter?</td><td>RSI, Stochastic, MACD cross, Bollinger touch, breakout of a level</td></tr>
<tr><td>Is volume confirming?</td><td>Volume, OBV, Chaikin, CMF</td></tr>
<tr><td>Where's my stop and how big?</td><td>ATR, Parabolic SAR, swing low/high</td></tr></table>
${tip('Example system: only longs when price is above the 200 SMA and ADX > 20. Enter when RSI(14) crosses back above 40 on a pullback. Stop at 2 × ATR. Exit when Parabolic SAR flips. You can build this in the backtester.')}`, { try: { type: 'route', route: 'backtest', label: 'Open the backtester' } });

  // =====================================================================
  // RISK & PSYCHOLOGY
  // =====================================================================
  add('Risk', 'risk-management', 'Risk management: the part that actually matters', 'How traders survive long enough for an edge to play out.', `
<p>Most traders who blow up don't have bad entries. They have no limits. The core rules:</p>
<ul>
<li><b>Risk a small, fixed % per trade</b>: 0.5–1% of the account is standard. At 1%, ten straight losses cost about 10%. At 10% per trade, the same streak costs about 65%.</li>
<li><b>Know your exit before you enter.</b> A stop isn't optional; it's what defines the risk.</li>
<li><b>Losses compound against you:</b> −50% needs +100% to recover, and −20% needs +25%.</li>
<li><b>Limit correlated bets.</b> Five tech stocks long is closer to one big trade than to five.</li>
<li><b>Daily loss limit:</b> stop trading for the day after, say, −2R or −2%.</li></ul>
${tip('Settings → Trading rules can enforce a stop on every position and a max-risk-% per trade.')}`, { try: { type: 'route', route: 'settings', label: 'Set your rules' } });

  add('Risk', 'position-sizing', 'Position sizing in one formula', 'Shares = dollars at risk ÷ distance to your stop.', `
<p><b>Shares = (Account × Risk %) ÷ (Entry − Stop)</b></p>
<p>Example: $25,000 account, 1% risk = $250. You buy at $50 with a stop at $47.50 ($2.50 risk per share), so 250 ÷ 2.50 = <b>100 shares</b> (a $5,000 position). If the stop is tighter at $49, you can buy 250 shares and still lose only $250.</p>
<p>This is why a wide stop is fine: you simply buy fewer shares. Your dollar risk stays constant across every trade, so no single trade can hurt you badly.</p>
${tip('The order ticket has a "Size by risk" button. Enter your stop and risk %, and it fills in the quantity.')}`, { try: { type: 'route', route: 'trade', label: 'Try the position sizer' } });

  add('Risk', 'r-multiples', 'R-multiples and expectancy', 'Measure every trade in units of risk so results are comparable.', `
<p><b>1R</b> is the amount you planned to risk on a trade (entry − stop × shares). Results are measured in R: a +$500 win on a trade that risked $250 is <b>+2R</b>, and getting stopped out exactly is <b>−1R</b>.</p>
<p><b>Expectancy</b> = average R per trade. If you win 40% of the time at +2.5R and lose 60% at −1R, expectancy is 0.4 × 2.5 − 0.6 × 1 = <b>+0.4R per trade</b>. That's a profitable system despite losing more often than winning.</p>
<ul><li>A high win rate with tiny wins and occasional huge losses often has <i>negative</i> expectancy.</li>
<li>You need roughly 30 or more trades before the numbers mean much.</li></ul>
${tip('Add a stop in the trade plan and Paper Desk records R automatically. Analytics shows your average R by setup.')}`, { try: { type: 'route', route: 'analytics', label: 'See your R stats' } });

  add('Risk', 'journaling', 'Journaling and weekly review', 'The fastest way to improve is reviewing your own data.', `
<p>For every trade, write down the <b>setup</b> (name it consistently, e.g. "Bull flag", "RSI2 dip"), <b>why</b> you took it, where your stop and target were, and afterwards whether you followed the plan.</p>
<h4>Weekly review checklist</h4>
<ul><li>Which setups have positive average R? Which are negative? Stop trading the negative ones.</li>
<li>Did you move stops, exit early, or take trades with no plan? Tag them "broke rules".</li>
<li>Look at the best and worst trades on the chart again. What did the chart show at entry?</li></ul>`, { try: { type: 'route', route: 'journal', label: 'Open the journal' } });

  add('Risk', 'psychology', 'Trading psychology traps', 'FOMO, revenge trading, and the disposition effect.', `
<ul>
<li><b>FOMO:</b> chasing a stock that has already run, with no plan. The entry is late and the stop is far away.</li>
<li><b>Revenge trading:</b> doubling up after a loss to "win it back". This is the single most common account killer.</li>
<li><b>Disposition effect:</b> selling winners too early (to lock in good feelings) and holding losers (to avoid admitting a loss). R-multiple tracking exposes this.</li>
<li><b>Overtrading:</b> taking B and C setups out of boredom.</li>
<li><b>Recency bias:</b> abandoning a sound system after three losses. Losing streaks are normal: a 50% win-rate system will lose 5 in a row fairly often.</li></ul>
${tip('Paper trading removes money fear but not these habits. Treat paper money as real, or the practice transfers badly.')}`);

  add('Risk', 'backtesting-pitfalls', 'Backtesting without fooling yourself', 'Overfitting, look-ahead bias and survivorship bias.', `
<ul>
<li><b>Overfitting:</b> tweaking parameters until the past looks perfect (RSI 13 instead of 14, a 2.3% stop). Such systems usually fail live. Prefer round, robust settings that work across many symbols and periods.</li>
<li><b>Look-ahead bias:</b> using information you couldn't have had. Paper Desk avoids this by acting on the <i>next</i> bar's open after a signal.</li>
<li><b>Survivorship bias:</b> testing only on today's winners (stocks that survived). Test on indexes such as SPY, QQQ and IWM too.</li>
<li><b>Too few trades:</b> 8 trades proves nothing. Look for 50 or more.</li>
<li><b>Compare to buy-and-hold:</b> a strategy that returned 40% while SPY returned 90% underperformed, unless it had much lower drawdown.</li></ul>
${tip('Test on one period (e.g. 2018–2021), then check it on a different one (2022–2025) that you didn\'t tune on.')}`, { try: { type: 'route', route: 'backtest', label: 'Open the backtester' } });

  add('Risk', 'replay-practice', 'Practicing with Replay mode', 'Trade past days bar-by-bar without knowing what happens next.', `
<p>Replay loads a real past trading day (when Alpaca is connected) and plays it one bar at a time. You can trade it with market, limit and stop orders, as if it were live.</p>
<ul><li><b>Blind mode</b> hides the symbol and date so you can't recall what happened.</li>
<li>Speed it up through quiet stretches and pause to think at key moments.</li>
<li>Every session is saved with its trades and P/L, so you can track improvement.</li></ul>
${tip('A good drill: replay 10 random days, taking only one setup (e.g. "first pullback to VWAP after the open"). Then check your stats for that setup.')}`, { try: { type: 'route', route: 'replay', label: 'Start a replay' } });

  // =====================================================================
  // STOCK STRATEGIES
  // =====================================================================
  add('Stock strategies', 'trend-following', 'Trend following', 'Buy strength, cut losers, and let winners run.', `
<p>The idea: markets trend more than random chance would suggest, so join established trends and hold until they end. Win rates are often 30–45%, but the winners are large.</p>
<h4>A simple version</h4>
<ul><li><b>Filter:</b> price above the 200 SMA (and ADX above 20).</li>
<li><b>Entry:</b> 50 SMA crosses above the 200 SMA, or a 50-day Donchian breakout.</li>
<li><b>Exit:</b> trailing stop (Parabolic SAR, 3 × ATR, or the 50 SMA).</li></ul>
${warn('Expect long stretches of small losses during sideways markets. The strategy only works if you take every signal, because a few huge winners pay for everything.')}`, { try: { type: 'backtest', preset: 'golden-cross', label: 'Backtest a golden cross' } });

  add('Stock strategies', 'breakouts', 'Breakout trading', 'Enter when price escapes a range on volume.', `
<p>A breakout is a decisive move through resistance (or support) after a consolidation. Good breakouts share several traits:</p>
<ul><li>A tight base or range, often with a Bollinger squeeze.</li>
<li>Volume well above average on the breakout bar.</li>
<li>A close beyond the level, not just an intrabar poke.</li></ul>
<p><b>Entry:</b> on the close above the level, or on the first retest of it. <b>Stop:</b> back inside the range, below the breakout bar's low. <b>Target:</b> the height of the range projected from the breakout, or trail it.</p>
${warn('Most breakouts fail. The edge comes from small losses on failures and big gains on the few that run.')}`, { try: { type: 'backtest', preset: 'donchian-breakout', label: 'Backtest Donchian breakouts' } });

  add('Stock strategies', 'pullbacks', 'Buying pullbacks in an uptrend', 'A better entry price on a stock that\'s already trending.', `
<p>Instead of chasing new highs, wait for the price to dip back to support within an uptrend:</p>
<ul><li><b>Trend:</b> price above the rising 50 SMA.</li>
<li><b>Pullback:</b> price touches the 20 EMA or 50 SMA, or RSI(14) dips to about 40, or the Stochastic goes below 20.</li>
<li><b>Trigger:</b> a bullish candle (hammer or engulfing) or RSI turning back up.</li>
<li><b>Stop:</b> below the pullback low. <b>Target:</b> the prior high or beyond.</li></ul>
<p>This offers a better risk/reward than breakouts because your stop sits close to the entry.</p>`, { try: { type: 'backtest', preset: 'trend-pullback', label: 'Backtest a pullback system' } });

  add('Stock strategies', 'mean-reversion', 'Mean reversion', 'Bet that stretched prices snap back toward average.', `
<p>Over short periods, prices that move too far too fast tend to revert. Classic setups:</p>
<ul><li><b>RSI(2) < 10</b> while above the 200 SMA: buy, then exit when RSI(2) > 70 or after 5 days. This works well historically on index ETFs.</li>
<li><b>Lower Bollinger Band touch</b> in a range (ADX < 20): buy, and target the middle band.</li></ul>
<p>Win rates are often 60–75% with small average gains. The danger is the trade that never reverts, so use a time stop and a hard stop.</p>
${warn('Mean reversion in a strong downtrend is "catching a falling knife". The 200 SMA filter is there for a reason.')}`, { try: { type: 'backtest', preset: 'rsi2', label: 'Backtest RSI(2)' } });

  add('Stock strategies', 'ma-crossover', 'Moving-average crossover systems', 'The simplest mechanical trend system.', `
<p>Go long when a fast MA crosses above a slow MA, and exit (or short) when it crosses back. Popular pairs: 9/21 EMA (swing), 20/50, 50/200 (position).</p>
<p>The trade-off: fast pairs give earlier signals but more whipsaws, while slow pairs are reliable but late. A crossover system's performance depends heavily on whether the market trended during the test.</p>`, { try: { type: 'backtest', preset: 'ema-cross', label: 'Backtest EMA 9/21' } });

  add('Stock strategies', 'macd-strategy', 'MACD momentum strategy', 'Trade signal-line crosses in the direction of the trend.', `
<p>Rules to test: price above the 200 SMA, then buy when MACD crosses above its signal line, and sell when it crosses below. Filtering by the 200 SMA removes many of the worst signals. Compare the results with and without the filter in the backtester. This is the best way to learn why filters matter.</p>`, { try: { type: 'backtest', preset: 'macd-trend', label: 'Backtest MACD + 200 SMA' } });

  add('Stock strategies', 'sar-strategy', 'Parabolic SAR trend strategy', 'Ride the trend until the dots flip.', `
<p>Buy when the SAR flips below price (the trend turns up) while ADX is above 20, and exit when the SAR flips back above. The SAR acts as both the entry signal and the trailing stop. Without the ADX filter it gets chopped up in ranges.</p>`, { try: { type: 'backtest', preset: 'psar-adx', label: 'Backtest SAR + ADX' } });

  add('Stock strategies', 'bollinger-strategy', 'Bollinger Band strategies', 'Squeeze breakouts and band bounces.', `
<ul><li><b>Squeeze breakout:</b> when bandwidth is at a multi-month low, enter on the first close outside the band, in that direction.</li>
<li><b>Band bounce:</b> in a range, buy when the close crosses back above the lower band, and target the middle band.</li></ul>
<p>The first is a trend strategy and the second a mean-reversion strategy. The same indicator gives opposite signals depending on the regime.</p>`, { try: { type: 'backtest', preset: 'bb-bounce', label: 'Backtest a band bounce' } });

  add('Stock strategies', 'vwap-daytrading', 'VWAP day-trading basics', 'Intraday levels that matter: VWAP, opening range, prior day high/low.', `
<ul><li><b>Opening range:</b> the high and low of the first 15–30 minutes. A break of it with volume often sets the day's direction.</li>
<li><b>VWAP pullback:</b> in a stock trending up from the open, buy the first pullback that holds VWAP, with the stop below VWAP.</li>
<li><b>Prior day high/low</b> are key reference levels.</li></ul>
${warn('Day trading has the most noise and the highest costs per dollar of profit. In the US, a margin account under $25k is limited to 3 day trades in 5 days (the pattern day trader rule).')}`, { try: { type: 'route', route: 'replay', label: 'Practice in Replay' } });

  // =====================================================================
  // OPTIONS
  // =====================================================================
  add('Options basics', 'options-basics', 'Options 101: calls and puts', 'Contracts that give the right, not the obligation, to buy or sell.', `
<ul><li>A <b>call</b> gives the buyer the right to <i>buy</i> 100 shares at the <b>strike price</b> until <b>expiration</b>. Calls profit when the stock rises.</li>
<li>A <b>put</b> gives the right to <i>sell</i> 100 shares at the strike. Puts profit when the stock falls.</li>
<li>The price of an option is the <b>premium</b>, quoted per share: a $2.50 premium costs $250 per contract.</li></ul>
<h4>Moneyness</h4>
<ul><li><b>In the money (ITM):</b> it has intrinsic value (a call strike below the stock price, or a put strike above it).</li>
<li><b>At the money (ATM):</b> the strike is about equal to the stock price.</li>
<li><b>Out of the money (OTM):</b> no intrinsic value, only time value.</li></ul>
<p><b>Premium = intrinsic value + extrinsic (time) value.</b> Extrinsic value decays to zero by expiration.</p>
<p><b>Buyers</b> pay premium for limited risk and leveraged upside, and need the move to happen fast enough. <b>Sellers</b> collect premium, have time decay on their side, and take on the risk of a big move.</p>
${tip('In Paper Desk, expiring options settle in cash at intrinsic value at 4:00 PM ET on expiration day. Real equity options usually settle in shares, and short options can be assigned early.')}`, { try: { type: 'route', route: 'options', label: 'Open an options chain' } });

  add('Options basics', 'options-chain', 'Reading an options chain', 'Bid/ask, volume, IV and the Greeks at a glance.', `
<p>The chain lists every strike for one expiration, with calls on the left and puts on the right.</p>
<ul><li><b>Bid/Ask:</b> you buy at the ask and sell at the bid. Wide spreads (e.g. 1.00/1.40) are costly, so prefer liquid strikes near the money with tight spreads.</li>
<li><b>Delta</b> roughly approximates the probability that the option finishes ITM. A 0.30-delta call has about a 30% chance.</li>
<li><b>IV</b> (implied volatility) shows how expensive options are. Compare it to the stock's usual IV.</li>
<li><b>Theta</b> is how much value the option loses per day, all else equal.</li>
<li>The highlighted band separates ITM strikes from OTM ones.</li></ul>`, { try: { type: 'route', route: 'options', label: 'Open the chain' } });

  add('Options basics', 'greeks', 'The Greeks', 'Delta, gamma, theta, vega: what moves your option\'s price.', `
<ul>
<li><b>Delta (Δ):</b> change in the option price per $1 move in the stock. A 0.50-delta call gains about $0.50 ($50 per contract) when the stock rises $1. Puts have negative delta. Position delta in "shares" = delta × 100 × contracts.</li>
<li><b>Gamma (Γ):</b> how fast delta changes. It's highest ATM near expiration, which is why short-dated options swing wildly.</li>
<li><b>Theta (Θ):</b> daily time decay. Long options lose theta every day; short options earn it. Decay accelerates in the final ~30 days.</li>
<li><b>Vega (ν):</b> change in price per 1-point change in IV. Long options gain when IV rises. Earnings "IV crush" hurts option buyers even when they get the direction right.</li>
<li><b>Rho:</b> sensitivity to interest rates. Minor for short-dated options.</li></ul>
${tip('The Dashboard shows your portfolio Greeks per underlying: total delta in share-equivalents, theta in $/day and vega in $ per IV point.')}`);

  add('Options basics', 'implied-volatility', 'Implied volatility and IV crush', 'Why options get expensive and then suddenly cheap.', `
<p>IV is the market's forecast of how much the stock will move, annualized and backed out of option prices. An IV of 30% implies about a 1-standard-deviation yearly move of ±30%, or about ±30%/√12 ≈ ±8.7% per month.</p>
<ul><li>IV rises before known events (earnings, FDA decisions) and during selloffs.</li>
<li>After the event, IV collapses (<b>IV crush</b>), so options lose value even if the stock moves.</li>
<li><b>High IV</b> favors selling premium (credit spreads, iron condors, cash-secured puts). <b>Low IV</b> favors buying (long calls/puts, debit spreads, calendars).</li></ul>
${tip('Without Alpaca, Paper Desk prices options with a base IV you set in Settings plus a skew. With Alpaca connected, you see real implied volatilities.')}`);

  add('Options basics', 'expiration-assignment', 'Expiration, exercise and assignment', 'What happens when an option expires, and the early-assignment risk of short options.', `
<ul><li>At expiration, ITM options are exercised automatically (in real markets, usually by $0.01 or more ITM), and OTM options expire worthless.</li>
<li>Option <b>sellers</b> can be <b>assigned</b> at any time on American-style options, most often for ITM calls right before an ex-dividend date.</li>
<li>Many traders close positions before expiration day to avoid "pin risk" (the stock closing right at the strike).</li></ul>
${warn('Paper Desk simplifies this: options settle in cash at intrinsic value at expiration, with no early assignment. Real brokers deliver shares, so a short put assigned means you buy 100 shares per contract.')}`);

  // =====================================================================
  // OPTIONS STRATEGIES
  // =====================================================================
  const os = (id, title, summary, body, template, extra = {}) => add('Options strategies', id, title, summary, body, { template, try: { type: 'builder', template, label: 'Build it' }, ...extra });

  os('long-call', 'Long call', 'Bullish with limited risk and leveraged upside.', `
<p><b>Setup:</b> buy 1 call. <b>Max loss:</b> the premium paid. <b>Max gain:</b> unlimited. <b>Breakeven:</b> strike + premium.</p>
<p>Choose 0.50–0.70 delta and 30–90 days to expiration so time decay doesn't eat you alive. Exit before the last 2–3 weeks, when theta accelerates.</p>
${warn('You must be right about direction <i>and</i> timing <i>and</i> size of the move. Cheap far-OTM calls are lottery tickets.')}`, 'long_call');
  os('long-put', 'Long put', 'Bearish bet, or portfolio insurance, with capped risk.', `
<p><b>Setup:</b> buy 1 put. <b>Max loss:</b> the premium. <b>Max gain:</b> strike − premium (if the stock goes to zero). <b>Breakeven:</b> strike − premium.</p>
<p>This is a safer way to bet on a decline than shorting stock. A <b>protective put</b> (long stock + long put) caps the downside on shares you own.</p>`, 'long_put');
  os('covered-call', 'Covered call', 'Earn income on shares you own by selling upside.', `
<p><b>Setup:</b> own 100 shares and sell 1 OTM call (often 0.20–0.30 delta, 30–45 DTE).</p>
<ul><li>You keep the premium no matter what.</li>
<li>If the stock rises above the strike, your gains are capped at the strike, and the shares get called away (in Paper Desk, you pay the intrinsic value in cash).</li>
<li>Downside risk is the same as owning the stock, cushioned only by the premium.</li></ul>
<p>Best on stocks you're happy to hold, in flat to slowly rising markets.</p>`, 'covered_call');
  os('cash-secured-put', 'Cash-secured put', 'Get paid to wait to buy a stock at a lower price.', `
<p><b>Setup:</b> sell 1 OTM put and hold enough cash to buy 100 shares at the strike.</p>
<ul><li>If the stock stays above the strike, you keep the premium.</li>
<li>If it falls below, you're obligated to buy at the strike, but your effective cost is strike − premium.</li>
<li><b>Max loss:</b> strike − premium (stock to zero). It's the same risk profile as a covered call.</li></ul>
<p>Only sell puts on stocks you actually want to own at that price.</p>`, 'csp');
  os('the-wheel', 'The wheel', 'Cash-secured puts → assignment → covered calls → repeat.', `
<ol><li>Sell cash-secured puts until assigned.</li>
<li>Own the shares, then sell covered calls above your cost basis.</li>
<li>When the shares are called away, go back to step 1.</li></ol>
<p>It generates steady income in sideways or rising markets. The risk is a stock that falls hard and keeps falling: you're left holding shares well below your cost, selling tiny call premiums.</p>
${tip('Paper Desk settles in cash, so to practice the wheel, buy the 100 shares yourself after a put expires ITM, then start selling calls.')}`, 'csp');
  os('vertical-spreads', 'Vertical spreads (debit and credit)', 'Defined-risk directional trades with two strikes.', `
<p>Buy one option and sell another of the same type and expiration at a different strike.</p>
<table class="simple"><tr><th>Spread</th><th>Legs</th><th>View</th><th>Type</th></tr>
<tr><td>Bull call</td><td>Buy lower call, sell higher call</td><td>Bullish</td><td>Debit</td></tr>
<tr><td>Bear put</td><td>Buy higher put, sell lower put</td><td>Bearish</td><td>Debit</td></tr>
<tr><td>Bull put</td><td>Sell higher put, buy lower put</td><td>Bullish/neutral</td><td>Credit</td></tr>
<tr><td>Bear call</td><td>Sell lower call, buy higher call</td><td>Bearish/neutral</td><td>Credit</td></tr></table>
<ul><li><b>Debit spread:</b> max loss = debit paid, max gain = width − debit.</li>
<li><b>Credit spread:</b> max gain = credit received, max loss = width − credit.</li></ul>
<p>Spreads are cheaper than single options, less sensitive to IV, and the risk is fully defined. A typical credit spread sells the 0.30 delta and buys protection $5 further out.</p>`, 'bull_put', { extraTemplates: ['bull_call', 'bear_put', 'bear_call'] });
  os('iron-condor', 'Iron condor', 'Profit if the stock stays inside a range.', `
<p><b>Setup:</b> a bull put spread below the price plus a bear call spread above it, same expiration.</p>
<ul><li>Max gain = total credit, kept if the stock finishes between the short strikes.</li>
<li>Max loss = wider wing width − credit.</li>
<li>Best in high IV and range-bound markets (low ADX). Common practice is to take profit at 50% of the max and manage it if a short strike is threatened.</li></ul>`, 'iron_condor');
  os('iron-butterfly', 'Iron butterfly', 'A tighter, higher-credit iron condor centered at the money.', `
<p>Sell an ATM straddle and buy wings for protection. It collects a large credit but has a narrow profit zone, and maximum profit only happens if the stock pins the center strike. It's mostly used when you expect very little movement.</p>`, 'iron_butterfly');
  os('long-butterfly', 'Long call butterfly', 'Cheap bet that the stock lands near a target price.', `
<p>Buy 1 lower call, sell 2 middle calls, buy 1 higher call (equal spacing). It costs a small debit and pays most if the stock finishes exactly at the middle strike. That gives a high reward-to-risk ratio but a low probability.</p>`, 'butterfly');
  os('straddle-strangle', 'Long straddle and strangle', 'Bet on a big move in either direction.', `
<ul><li><b>Straddle:</b> buy an ATM call and an ATM put. You profit if the stock moves more than the total premium either way.</li>
<li><b>Strangle:</b> buy an OTM call and an OTM put. It's cheaper but needs a bigger move.</li></ul>
${warn('These are popular before earnings, but IV crush after the announcement often makes them lose even when the stock moves. The move must beat what was already priced in.')}`, 'long_straddle', { extraTemplates: ['long_strangle'] });
  os('calendar-spread', 'Calendar spread', 'Sell near-term time decay and own longer-dated time.', `
<p>Sell a near-term option and buy a longer-dated option at the same strike. The short option decays faster. Calendars profit if the stock stays near the strike until the front month expires, and benefit if IV rises.</p>
${tip('The payoff diagram for calendars uses the model value of the back-month option at the front expiration, so it\'s an estimate.')}`, 'calendar');
  os('collar', 'Protective put and collar', 'Insurance for stock you own.', `
<ul><li><b>Protective put:</b> long stock + long put. Your loss is limited to below the put strike, at the cost of the premium.</li>
<li><b>Collar:</b> long stock + long put + short call. The call premium pays for the put, giving a cheap hedge but capping upside at the call strike.</li></ul>`, 'collar');

  // =====================================================================
  // GLOSSARY (used for hover tooltips everywhere)
  // =====================================================================
  const G = {
    'bid': 'Highest price a buyer is currently willing to pay. You sell at the bid.',
    'ask': 'Lowest price a seller will accept. You buy at the ask.',
    'spread': 'Gap between bid and ask, a hidden cost on every round trip. Also a multi-leg options position.',
    'market order': 'Fill immediately at the best available price. Guaranteed fill, not a guaranteed price.',
    'limit order': 'Fill only at your price or better. Guaranteed price, not a guaranteed fill.',
    'stop order': 'Becomes a market order once the price touches the stop. Used to cut losses.',
    'stop limit': 'Becomes a limit order once the stop triggers. Can miss the fill on a gap.',
    'trailing stop': 'A stop that follows the price by a fixed $ or % and never moves backward.',
    'bracket': 'An entry with an attached take-profit and stop-loss. When one fills, the other cancels.',
    'oco': 'One-cancels-other: two orders where filling one cancels the other.',
    'tif': 'Time in force: how long an order stays working (Day or GTC).',
    'gtc': "Good 'til canceled: the order stays open until filled or cancelled.",
    'extended hours': 'Pre-market (4–9:30 AM ET) and after-hours (4–8 PM ET) trading. Thin and volatile.',
    'long': 'Owning something, so you profit if it rises.',
    'short': 'Selling borrowed shares, so you profit if the price falls. Risk is theoretically unlimited.',
    'buying power': 'Cash available for new trades after collateral is set aside for shorts and short options.',
    'equity': 'Total account value: cash plus the market value of all positions.',
    'collateral': 'Cash set aside to cover the worst-case loss of short stock or short options.',
    'unrealized': 'Paper profit or loss on open positions.',
    'realized': 'Profit or loss locked in by closing a position.',
    'r-multiple': 'Profit or loss divided by the amount you planned to risk. +2R means you made twice your risk.',
    'expectancy': 'Average result per trade. Positive expectancy means the system makes money over many trades.',
    'drawdown': 'Decline from a peak in account value. Max drawdown is the worst peak-to-trough drop.',
    'profit factor': 'Gross profits ÷ gross losses. Above 1.5 is good; below 1 loses money.',
    'win rate': 'Percentage of closed trades that were profitable. Meaningless without average win/loss size.',
    'sharpe': 'Return per unit of volatility (annualized). Above 1 is good, above 2 is excellent.',
    'cagr': 'Compound annual growth rate: the steady yearly return that would produce the same result.',
    'exposure': 'Percentage of time the strategy had a position open.',
    'slippage': 'Difference between expected and actual fill price.',
    'commission': 'Broker fee per trade or per contract.',
    'volatility': 'How much a price moves. Usually measured as annualized standard deviation of returns.',
    'iv': 'Implied volatility: the market\'s expected future volatility, backed out of option prices.',
    'iv crush': 'Sharp drop in implied volatility after an event like earnings, which deflates option prices.',
    'delta': 'Option price change per $1 move in the stock. Also a rough probability of finishing in the money.',
    'gamma': 'How fast delta changes as the stock moves. Highest at the money near expiration.',
    'theta': 'Option value lost per day from time decay. Negative for buyers, positive for sellers.',
    'vega': 'Option price change per 1-point change in implied volatility.',
    'rho': 'Option price sensitivity to interest rates.',
    'strike': 'Price at which an option lets you buy (call) or sell (put) the stock.',
    'expiration': 'Last day an option exists. US equity options stop trading at 4 PM ET.',
    'dte': 'Days to expiration.',
    'premium': 'Price of an option per share. Multiply by 100 for one contract.',
    'itm': 'In the money: the option has intrinsic value.',
    'otm': 'Out of the money: the option has only time value.',
    'atm': 'At the money: strike about equal to the stock price.',
    'intrinsic': 'Value if exercised now: stock − strike for calls, strike − stock for puts (minimum 0).',
    'extrinsic': 'Time value: premium minus intrinsic value. Decays to zero by expiration.',
    'call': 'Option giving the right to buy 100 shares at the strike.',
    'put': 'Option giving the right to sell 100 shares at the strike.',
    'covered call': 'Owning 100 shares and selling a call against them for income.',
    'cash-secured put': 'Selling a put while holding enough cash to buy the shares at the strike.',
    'debit': 'Net amount paid to open a position.',
    'credit': 'Net amount received to open a position.',
    'assignment': 'When an option seller is required to fulfil the contract (buy or sell the shares).',
    'breakeven': 'Stock price at expiration where the position neither makes nor loses money.',
    'pop': 'Probability of profit: estimated chance the position makes at least $0.01 at expiration.',
    'max loss': 'The most the position can lose (at expiration, for options).',
    'support': 'Price area where buying has repeatedly stopped declines.',
    'resistance': 'Price area where selling has repeatedly capped rallies.',
    'trend': 'Persistent direction: higher highs and lows (up) or lower highs and lows (down).',
    'candlestick': 'Bar showing open, high, low and close for one period.',
    'volume': 'Number of shares traded in a period.',
    'vwap': 'Volume-weighted average price for the day. An intraday fair-value benchmark.',
    'backtest': 'Testing a rule-based strategy on historical data.',
    'overfitting': 'Tuning a strategy so precisely to past data that it fails on new data.',
    'benchmark': 'What you compare your results to. Usually SPY (the S&P 500).',
    'setup': 'The named pattern or reason for a trade, e.g. "Breakout". Used to group results.',
    'position sizing': 'Choosing how many shares so a stop-out loses a fixed amount.',
  };

  window.LEARN = { lessons: L, glossary: G, cats: ['Start here', 'Basics', 'Indicators', 'Risk', 'Stock strategies', 'Options basics', 'Options strategies'] };
})();
