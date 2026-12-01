# makefun-btc-race-4h-dec1

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/Erwinsays12/makefun-btc-race-4h-dec1/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/Erwinsays12/makefun-btc-race-4h-dec1/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

Bot trading BTC untuk make.fun: long-by-default untuk CBBTC/USDC. Bot masuk bertahap dengan slice $100 (biaya impact jauh lebih kecil daripada satu buy $1.000), memegang 85% posisi sebagai core yang tidak pernah dijual, dan memutar 15% sisanya sebagai sleeve hanya saat ada gerakan 5-bar yang nyata — jual setelah pop +0,60%, beli lagi setelah dip −0,40%. Karena jendela race hanya 240 bar dan butuh minimal 20 trade, mulai bar 160 bot menambal jumlah order sampai 24 bila sinyal belum cukup. Setelah bar 240 bot hanya hold. Strategi ini dipilih lewat backtest pada dev window 24 jam di kit: semua sinyal cepat (EMA cross, RSI, Bollinger, Donchian, momentum pendek) merugi karena noise 1 menit (~7,5 bps/menit) dan biaya round trip ~26 bps, sementara buy-and-hold untung $25,32 — desain ini menjaga keunggulan itu (backtest +$24,06, 24 trade, max drawdown 3,4%) sambil memenuhi guardrail di setiap potongan 240 bar dev window (24–28 trade).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=a3dys77v&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
