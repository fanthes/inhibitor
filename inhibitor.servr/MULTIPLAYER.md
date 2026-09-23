# Inhibitor — arkadaşınla nasıl oynanır# Inhibitor — arkadaşınla nasıl oynanır

## SORU: CS gibi "public lobi listesi" nasıl olur?
Oyun şu an **bunu destekliyor**; eksik olan tek şey **internette erişilebilir bir röle adresi**.
Röleyi sen bir kez yayına alacaksın, adresini oyunun içine gömeceğiz, ondan sonra:

* oyuncu oyunu açar → MULTIPLAYER → **açık lobiler listesi dolu gelir** (hiçbir şey yazmadan),
* **SUNUCU KUR** → oda herkesin listesinde görünür → **KATIL** ile girilir.

Yani CS'deki mantığın aynısı: liste = sunucu, sen sadece sunucunun adresini biliyorsun.

---

## 5 DAKİKADA YAYINA ALMA (ücretsiz seçenekler)

Röle `server/relay.mjs` — tek dosya, tek bağımlılık (`ws`), HTTP health endpoint'i var,
platform şablonları hazır (`Dockerfile`, `fly.toml`, `render.yaml`, `railway.json`).

### Seçenek A — Fly.io (önerilen: gerçek `wss://`, kullanılmadığında uyur)
```bash
cd server
npm install -g flyctl        # bir kez
flyctl auth signup           # ücretsiz hesap + kart doğrulaması (ücret yok)
flyctl launch --copy-config --name <benzersiz-ad>
flyctl deploy
```
Çıktıdaki adres senin rölen: **`wss://<benzersiz-ad>.fly.dev`**
`fly.toml` içinde `auto_stop_machines = "suspend"` var → kimse oynamazken ücret işlemez.

### Seçenek B — Render.com (en kolay, kredi kartı istemez)
1. Reponu GitHub'a it. `server/render.yaml` dosyasını kök dizine `render.yaml` olarak kopyala.
2. Render → **New + → Blueprint** → reponu seç → **Apply**.
3. Bitince adres: **`wss://inhibitor-relay.onrender.com`**
   (ücretsiz planda 15 dk hareketsizlikte uykuya geçer; ilk bağlantı ~30 sn sürebilir)

### Seçenek C — Railway / Koyeb / Cloud Run
Repo kökünde `railway.json` var → **Deploy from repo** de, bitti. HTTPS verdikleri için adres `wss://…`.

### Seçenek D — Kendi VPS'in (en stabil)
```bash
# sunucuda:
apt install -y nodejs npm
git clone <repo> && cd <repo>/server && npm install
node relay.mjs &                      # 8787'de dinler
# TLS için Caddy (otomatik sertifika):
#   relay.ornek.com { reverse_proxy 127.0.0.1:8787 }
```
Adres: **`wss://relay.ornek.com`**

### Seçenek E — Kod yazmadan, 2 dakikada tünel (denemek için)
```bash
cd server && npm install && node relay.mjs &
cloudflared tunnel --url http://localhost:8787   # çıkan https://… → wss://… olarak kullan
```

---

## ADRESİ OYUNA GÖMME (tek satır + build)

`src/net/config.ts`:
```ts
export const DEFAULT_RELAY_URL = "wss://<senin-adresin>";   // ← buraya yapıştır
```
```bash
npm run build     # dist/index.html tek dosya → itch.io'ya yükle
```
Bitti. Oyun açıldığında MULTIPLAYER ekranı **CLOUD RELAY · CONNECTED** olarak gelir ve
açık lobiler listesi dünyanın her yerinden gerçek sunucularla dolar.

> Yeniden build almadan denemek istersen: oyunu `?relay=wss://…` parametresiyle aç
> (`https://…/index.html?relay=wss://test.example.com`) ya da hosting sayfana
> `window.INHIBITOR_RELAY = "wss://…"` satırını ekle. Üçü de kodda destekleniyor.

---

## Diğer yollar (röle gerekmeyen durumlar)

| Yol | Sunucu | Otomatik liste | Ne zaman |
| --- | --- | --- | --- |
| **Bulut röle (yukarıdaki adımlar)** | Var, senin adresin | **Evet** | Yayınlanmış oyun, CS benzeri deneyim |
| Aynı tarayıcı, iki sekme | Yok | Evet | Geliştirme/test |
| DOĞRUDAN BAĞLANTI (WebRTC davet kodu) | Yok | Hayır (kod elle taşınır) | Sunucu kuramadığın an, arkadaşla 1-1 |
| WebSocket rölesi (kendi makinende) | Var (LAN) | Evet | Aynı ağdaki testler |

**Neden sunucusuz otomatik keşif olmaz?** Tarayıcılar birbirinin adresini kendiliğinden
öğrenemez; iki makinenin **buluşması** için her zaman çalışır bir buluşma noktası gerekir.
WebRTC yalnızca *veri* yolunu sunucusuz yapar (DOĞRUDAN BAĞLANTI), *liste* için sunucu şart.

---

## Röle ne yapıyor?
- `roomId` **olmayan** mesajlar herkese yayınlanır → **açık lobi listesi** böyle oluşur
- `roomId` **olan** mesajlar yalnızca o odadaki soketlere gider → odalar birbirini görmaz
- `GET /health` (platform sağlık kontrolü), `GET /stats` (canlı oda/oyuncu sayısı),
  `GET /` (adresi ve istatistikleri gösteren basit sayfa)
- Ölü soketler 20 sn'de bir temizlenir, oda başına oyuncu limiti istemci tarafında uygulanır

## Test edildi
`scratch/relay-live.test.cjs` gerçek röleyi başlatıp iki WebSocket istemcisiyle
keşif, katılma, hareket, snapshot, chat, **oda izolasyonu**, kopma, `/health`, `/stats`
ve landing sayfasını doğrular (14 kontrol). `scratch/config.test.ts` adres çözümlemesini
doğrular (6 kontrol).
