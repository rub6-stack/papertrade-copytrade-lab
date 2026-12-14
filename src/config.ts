export interface AppConfig {
  port: number;
  startingEquity: number;
  costModel: "papertrade" | "hyperliquid";
  binanceDataUrl: string;
  hyperliquidInfoUrl: string;
  hyperliquidWsUrl: string;
  hyperEvmRpcUrl: string;
  hyperEvmRpcs: string[];
  indexChunk: number;
  papertradeHttp: string;
  papertradeExchange: string;
  eventsFile: string;
  defaultCoin: "BTC" | "ETH";
  candleLimit: number;
  chainLookbackBlocks: number;
  leaderboardAccounts: number;
  tradesPages: number;
  evolutionWindowMs: number;
  evolutionAccelMs: number;
  variantCap: number;
  livePollMs: number;
  sqlitePath: string;
}

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const cost = env.COST_MODEL === "hyperliquid" ? "hyperliquid" : "papertrade";
  const coin = env.DEFAULT_COIN === "ETH" ? "ETH" : "BTC";
  return {
    port: num("PORT", 3000),
    startingEquity: num("STARTING_EQUITY", 1000),
    costModel: cost,
    binanceDataUrl: env.BINANCE_DATA_URL || "https://data-api.binance.vision",
    hyperliquidInfoUrl: env.HYPERLIQUID_INFO_URL || "https://api.hyperliquid.xyz/info",
    hyperliquidWsUrl: env.HYPERLIQUID_WS_URL || "wss://api.hyperliquid.xyz/ws",
    hyperEvmRpcUrl: env.HYPEREVM_RPC_URL || "https://rpc.hyperliquid.xyz/evm",
    hyperEvmRpcs: (env.HYPEREVM_RPCS || "https://rpc.hyperliquid.xyz/evm,https://hyperliquid.drpc.org").split(",").map((item) => item.trim()).filter(Boolean),
    indexChunk: Math.min(400, Math.max(20, num("INDEX_CHUNK", 120))),
    papertradeHttp: env.PAPERTRADE_HTTP || "https://exchange.papertrade.xyz",
    papertradeExchange: (env.PAPERTRADE_EXCHANGE || "0x6cd5661646289fb6e65ea5c032310fded797d0a2").toLowerCase(),
    eventsFile: env.PAPERTRADE_EVENTS_FILE || "",
    defaultCoin: coin,
    candleLimit: Math.min(5000, Math.max(100, num("CANDLE_LIMIT", 1500))),
    chainLookbackBlocks: Math.min(80000, Math.max(900, num("CHAIN_LOOKBACK_BLOCKS", 18000))),
    leaderboardAccounts: Math.min(40, Math.max(0, num("LEADERBOARD_ACCOUNTS", 24))),
    tradesPages: Math.min(6, Math.max(1, num("TRADES_PAGES_PER_ACCOUNT", 2))),
    evolutionWindowMs: num("EVOLUTION_WINDOW_MS", 7 * 24 * 3600 * 1000),
    evolutionAccelMs: num("EVOLUTION_ACCEL_MS", 0),
    variantCap: Math.min(48, Math.max(4, num("VARIANT_CAP", 12))),
    livePollMs: Math.max(5000, num("LIVE_POLL_MS", 20000)),
    sqlitePath: env.SQLITE_PATH || "./data/eendjes.db",
  };
}
