export type Side = 1 | -1;
export type Coin = "BTC" | "ETH";

export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface FlowBar {
  t: number;
  apes: number;
  longApes: number;
  shortApes: number;
  closes: number;
  liqN: number;
  liqLongNot: number;
  liqShortNot: number;
  levSum: number;
  levN: number;
  hiLev: number;
  imb: number | null;
  apeZ: number | null;
  liqZ: number | null;
  levMed: number | null;
  hiLevShare: number | null;
  ret: number | null;
  sd: number | null;
}

export interface PtEvent {
  time: number;
  kind: "open" | "close" | "liquidation";
  coin: Coin;
  wallet: string;
  side: Side;
  leverage: number;
  margin: number;
  notional: number;
  price: number;
  pnl?: number;
  positionId?: string;
  source: string;
}

export interface WalletStat {
  wallet: string;
  pnl: number;
  trades: number;
  wins: number;
  liqs: number;
  holdMsSum: number;
  holdN: number;
  lastSide: Side;
  lastTime: number;
  negWeeks: number;
  dropped: boolean;
}
