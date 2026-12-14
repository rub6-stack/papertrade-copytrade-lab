# Eendjeslab

Papieren simulator voor tactieken op **Papertrade** (synthetische swaps tegen de LP, prijs = Hyperliquid-mid). Het programma **leest** publieke data en **rekent** een simulatie. Het ondertekent niets, verbindt geen wallet en stuurt geen order.

Dit is een onderzoekslab, geen winstmachine. In de meegestuurde analyses (14 dec 2026) voorspelt de ape-telling volatiliteit en geen richting. Copytrade hield geen stand in een walk-forward. De enige liq-sweep-kandidaat is een **short na een short-squeeze**, met flinke kanttekeningen. Esoterische eendjes zijn hypothesen. De weektoets schrapt wie na kosten onder nul eindigt. Een vervanger begint opnieuw op 1000.

## Kosten (standaard: Papertrade)

Geen maker/taker, geen funding, geen spread, geen gas, geen slippage. Instap en uitstap op de mid. Alleen een winnende close betaalt, in deze volgorde (`src/settle/ptsettle.ts`, dezelfde som als `ptsettle.py`):

1. deadband 0,2 bps
2. holdback (standaard 0,75–6 bps, max ~1,2 bps; weekend 0,3–10 bps, max ~2 bps)
3. impact `0,9 / (1 + 1/(move·15000) + 100000/(1e6·move·PM))` met PM 814,598 (BTC) en 483,979 (ETH)
4. 2% win fee

Een verlies kost niets extra. Harde bust op `1/hefboom − 5 bps`: de hele margin is weg. De 2% liquidatiefee komt uit die margin, niet erbovenop. Stop en tijd-exit krijgen 1 bps latency, want Papertrade heeft geen native stop.

Limieten die de ranking aanhoudt: min €10 margin, min €500 notional, max €10M, max 1000×. De hefboom-sweep zet die minimums even uit, anders zie je de bust van 250×/1000× niet bij een start van €1000 (margin = equity / hefboom zou onder €10 vallen). Dat staat zo in het scherm.

`COST_MODEL=hyperliquid` is een optioneel ander model (tier-0 0,045% / 0,015%, uurfunding, een gelabelde slippage-benadering uit één orderboeksnapshot). Dat is **niet** Papertrade.

## Eendjes

Elk begint op **1000** (euro-label, gesimuleerd). Notional = equity, behalve kopie, verliezers, giga en dwerg.

Als het saldo op is, of te klein voor een legale order (minimaal €10 margin en €500 notional), wordt er meteen weer 1000 bijgezet. De teller wordt −1, −2, −3 (levens). Ingelegd = 1000 × (1 + bijvullingen). Netto = saldo − ingelegd. Vijf busts zijn dus ongeveer −5000, ook als het saldo er weer als 1000 uitziet. De netto-lijn krijgt een rode stip op elke bijvulling. De weektoets gebruikt dat netto, inclusief bijvullingen. Een vervanger begint opnieuw op 1000 met 0 levens kwijt.

| Id | Idee |
|---|---|
| E1 Kudde | mee met een scheve ape-piek |
| E2 Tegen | fade van een ape-piek, geen TP |
| E3 Uitputting | grote candle die apes najagen |
| E4 Liq-jager | tegen een zwerm ≥500× |
| E5 Slim | smart-set, wekelijks, 30 dagen, geen lookahead |
| E6 Stil | momentum alleen bij ape-z < 0 |
| Squeeze-fade | **alleen short** na shorts geliquideerd (z≥5), bevestiging, 30 min, SL 40, advies 20× |
| Giga-ape | meerdere clips, elk apart afgerekend |
| Kopie | lange holds, inzet €25, hefboom 25–50, schorsing na 2 rode weken |
| Verliezers | fade alleen als hun richting historisch fout was |
| Verhouding | long/short-ratio → volgende candle, causaal |
| Doorbraak / Scalp | alleen mét orderflow |
| Funding | blijft vlak: Papertrade heeft geen funding |
| Numerologie, Maan, Thun, Poort | kalenderhypothesen, Thun via een korte maanbenadering (geen JPL) |
| Illuminati | gewogen stem van die signalen plus 0,618 |
| GG30 | Gann-30, tijd-Fibonacci, fractal, Benford, Hurst, octaven |
| Eb en vloed | getijbenadering, of een band rond een gemiddelde |
| Dwerg Bijbel | 7 / 40 / 49 / 144 / 666, kleinere contrarian inzet |
| Munt | vaste toevalsreeks, dezelfde kosten |
| Doombot 1000× | all-in 1000× als numerologie, 11:11, 666, 69, maan/tij, Thun, Gann en knopen samenvallen. Bust rond 5 bps veegt de 1000 weg |

De maanlengte is een korte Meeus-achtige benadering. Goed genoeg voor dierenriem en springtij, niet voor navigatie.

## Engine room

The main screen is the Eendjes Engine: a reactor whose color and pulse follow total net PnL and recent mid volatility, with one thruster per eendje. Green is profit, red is loss, a ring flares on a liquidation, and −1/−2 is the refill count. Dead modules are ejected. Telemetry is RPM (trades per minute), temperature (drawdown), and fuel (equity versus injected capital). The scanner is a radar; only an `echt` anomaly can install a new module. DETAIL still has the numbers.

## Scherper

- Live prijs is de Hyperliquid-mid (`allMids` websocket, ongeveer elke seconde). Binance 1m is alleen backfill als de historie langer moet, of als de mid ontbreekt.
- Een bust kijkt naar de wick. Zitten stop én bust in dezelfde candle, dan wint de bust.
- Exchange-logs worden gepagineerd opgeslagen in SQLite (`SQLITE_PATH`, op Railway een volume op `/data`). Lukt het bestand niet, dan blijft de tape in het geheugen. De dekking staat als badge op elk eendje.
- Tab Check rekent echte closes opnieuw met `ptsettle` en toont mediaan en p90 van de fout in bps. Een holdback-schaal tussen 0,75 en 1,25 wordt alleen gezocht, niet stilletjes aangezet.
- Maan en tij gebruiken `astronomy-engine`. De maansknoop blijft een korte reeks.
- Tab Enge dingen scant features tegen de volgende 1/5/15/60 minuten en tegen liquidatiegolven. Benjamini-Hochberg plus een out-of-sample check. Alleen `echt` mag een eendje spawnen. De rest is `toeval`.
- Elk eendje staat naast de munt-controle. Een bootstrap van de trades toont de geluksband.

## Data

- Koers: Binance 1m via `data-api.binance.vision` (correlatie met HL ~0,99 in het rapport). Valt terug op Hyperliquid `candleSnapshot` (die bewaart maar een paar dagen 1m).
- Events: HyperEVM-logs van `0x6cd5661646289fb6e65ea5c032310fded797d0a2`. Open / close / liquidatie zijn gekoppeld aan een echte account-trade (positie 2631997 en een PositionClosed). Alleen het recente blokvenster, niet de hele okt–dec-tape.
- Een leaderboard-steekproef komt uit `exchange.papertrade.xyz` en is **niet** de volle 800k trades.
- `PAPERTRADE_EVENTS_FILE` kan een JSON `{ "events": [...] }` laden als je de collector-export hebt. Zonder events blijven flow-eendjes vlak. Er worden geen apes verzonnen.

## Lokaal

```bash
npm install
npm test
npm run build
npm start
```

Open `http://localhost:3000`. De poort is `PORT` (standaard 3000).

## Railway

Eén service, Dockerfile.

1. Nieuw project → Deploy from repo (deze branch) of `railway up` vanuit deze map.
2. Railway zet `PORT` zelf. De server luistert op `process.env.PORT` en `0.0.0.0`.
3. Start command (staat ook in de image): `node dist/server/index.js`
4. Healthcheck: `GET /api/health`
5. Variabelen (allemaal optioneel, zie `.env.example`):

| Variabele | Default |
|---|---|
| `PORT` | door Railway gezet |
| `STARTING_EQUITY` | `1000` |
| `COST_MODEL` | `papertrade` |
| `DEFAULT_COIN` | `BTC` |
| `CANDLE_LIMIT` | `1500` |
| `CHAIN_LOOKBACK_BLOCKS` | `18000` |
| `LEADERBOARD_ACCOUNTS` | `24` |
| `EVOLUTION_WINDOW_MS` | `604800000` (7 dagen) |
| `EVOLUTION_ACCEL_MS` | leeg. Zet `300000` om de weektoets in 5 minuten te oefenen |
| `BINANCE_DATA_URL` | `https://data-api.binance.vision` |
| `HYPEREVM_RPC_URL` | `https://rpc.hyperliquid.xyz/evm` |
| `PAPERTRADE_HTTP` | `https://exchange.papertrade.xyz` |
| `PAPERTRADE_EXCHANGE` | `0x6cd5661646289fb6e65ea5c032310fded797d0a2` |
| `PAPERTRADE_EVENTS_FILE` | leeg |

Geen API-sleutel. Geen private key. Na de deploy is de URL de simulatie; er gaat geen geld doorheen.

## Eerlijk

- Ape-count is geen richting.
- Copytrade was in de walk-forward niet winstgevend. Dit scherm herhaalt dat.
- Squeeze-fade is geselecteerd uit 288 varianten, verdiende in dalende weken en was ~0 in de stijgende week. 250× en hoger slopen de edge (bust vóór de stop).
- Esoterie overleeft alleen als de week na `ptsettle` positief is. Anders gaat ze eruit, net als de rest.
