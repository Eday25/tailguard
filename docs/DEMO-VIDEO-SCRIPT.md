# TailGuard — Skrip Video Demo (≤ 3 menit)

Untuk direkam user dari HP sekitar 14 Des 2026. Total target **±2 menit 50 detik**.
Narasi bahasa Inggris sederhana (untuk juri Superteam), instruksi layar bahasa Indonesia.
Baca narasi apa adanya, pelan dan jelas — tidak perlu hafal, boleh baca dari HP lain / kertas.

## Persiapan sebelum rekam (5 menit)

1. Buka demo publik di browser HP: https://tailguard.beacon.host
   - Demo ini snapshot read-only dari output agent asli. Sebelum rekam, minta Su
     refresh snapshot-nya supaya timestamp "data as of" di halaman masih baru.
2. Putar HP ke **landscape** (mendatar) kalau bisa — dashboard lebih terbaca.
   Kalau tidak bisa, portrait juga tidak apa-apa, zoom sedikit.
3. Nyalakan mode "Jangan Ganggu" supaya notifikasi tidak masuk rekaman.
4. **JANGAN** tampilkan file `.env`, API key, atau keypair. Video hanya
   dashboard publik + Solana Explorer. Itu saja.
5. Latihan sekali tanpa rekam: scroll dari atas ke bawah, tap satu token,
   scroll ke bagian alerts + Memo anchors, tap satu link explorer.
6. Rekam layar + suara (screen recorder bawaan HP). Salah baca di tengah?
   Berhenti sebentar, ulangi kalimat itu — nanti dipotong, atau rekam ulang
   dari awal, totalnya cuma 3 menit.

## Urutan layar + narasi

### 0:00–0:18 — Pembuka (layar: bagian atas dashboard, judul TailGuard terlihat)

> "Hi, this is TailGuard. It watches small Solana tokens — the long tail —
> and tells you when one becomes risky, and exactly why."

### 0:18–0:45 — Dashboard live (layar: scroll pelan ke watchlist, token paling berisiko di atas)

> "This is the live dashboard. The agent checks every token on the watchlist
> on a cycle. Each token gets a risk score from zero to one hundred.
> Higher means riskier. The riskiest token is always shown first.
> The time on the page shows when the data was observed."

### 0:45–1:20 — Evidence panel (layar: tap satu token, tunjukkan tabel faktor; scroll pelan)

> "Tap a token and you see the evidence panel. Every point of the score is
> explained: liquidity, holder concentration, mint authority, freeze
> authority, pool age, volatility, and trading churn.
> Each factor shows the real value, the points it added, and where the data
> came from. No guessing — if data is missing, the confidence goes down
> instead of inventing a number."

### 1:20–1:45 — Delta brief (layar: tunjukkan baris "Δ ..." di kartu token / snapshot history)

> "TailGuard also compares each check with the previous one. This delta
> brief says in plain words what changed — for example, liquidity down,
> or the top holders now own a bigger share. So you do not just see a
> score, you see what moved."

### 1:45–2:08 — Delta alert (layar: scroll ke "Risk-level alerts")

> "When a token crosses into a new risk level — say from low to moderate —
> the agent records an alert here, with the reason. This is the moment a
> holder needs to pay attention."

### 2:08–2:38 — Anchor Memo devnet (layar: scroll ke "Solana devnet Memo anchors", tap satu link explorer, tunjukkan transaksi + memo)

> "And the agent proves it acted. For every risk-level change, it signs a
> Memo transaction on Solana devnet. The memo contains the hash of the exact
> data snapshot behind the alert. Anyone can open this explorer link and
> verify it. The agent never trades and never touches user wallets."

### 2:38–2:55 — Penutup (layar: kembali ke atas dashboard, atribusi CoinGecko terlihat)

> "TailGuard is powered by CoinGecko onchain data, cross-checked directly
> with Solana RPC. Market data by CoinGecko. Thank you for watching."

## Catatan jujur untuk perekaman

- Angka skor/token yang disebut: baca yang tampil di layar saat itu juga,
  jangan pakai angka dari skrip ini (skrip sengaja tidak menyebut angka
  spesifik supaya tidak basi).
- Kalau saat rekam tidak ada alert baru, pakai alert + anchor yang sudah ada
  di halaman (anchor pertama terkonfirmasi 8 Des 2026) — itu data asli,
  bukan contoh buatan. Narasi di atas tetap akurat.
- Jangan klaim demo publik ini interaktif: ini snapshot read-only dari
  output agent asli, dan timestamp-nya tampil di halaman. Versi lokalnya
  bisa "Run agent cycle now" dan "Add & score" (lihat README).
- Setelah rekam: kirim file videonya ke Su untuk dicek sebelum upload,
  lalu link video dimasukkan ke draf submit (`docs/SUPERTEAM-SUBMISSION.md`).
