# Inhibitor — itch.io yayın notları

## Yükleme
1. `npm run build` çalıştır.
2. `dist/index.html` **tek dosyadır** (tüm JS/CSS içine gömülü, harici istek yok).
3. itch.io → *Create new project* → **Kind of project: HTML** → yüklenen zip içine **sadece `index.html`** koy
   (zip adı serbest; kök dizinde `index.html` olmalı).
4. Görünüm ayarları: **Embed in page**, boyut olarak **1920×1080** veya "Fullscreen button" seçeneğini işaretle.
   Oyunun kendi tam ekran butonu sağ altta (⛶) ve oyun bunu engelli iframe'lerde sessizce yutar.
5. **Mobile-friendly: kapalı** bırak — fare kilidi ve klavye gerekiyor.

## YAYIN ÖNCESİ TEK ADIM (public lobi listesi için)
1. `server/` klasörünü bir buluta koy (Fly.io / Render / Railway — şablonlar hazır):
   ayrıntılı komutlar **MULTIPLAYER.md → "5 DAKİKADA YAYINA ALMA"**.
2. Çıkan adresi (ör. `wss://inhibitor-relay.fly.dev`) **`src/net/config.ts` → `DEFAULT_RELAY_URL`**
   satırına yaz, `npm run build` yap, `dist/index.html`'i itch.io'ya yükle.
Bitti — oyuncular hiçbir şey yazmadan açık lobileri görür ve CS mantığıyla katılır.

## Teknik notlar (oyun bunları zaten karşılıyor)
- **Tek dosya, harici bağımlılık yok** — CDN, font, görsel ya da ağ isteği yok; çevrimdışı çalışır.
- **Ses** yalnızca ilk kullanıcı tıklamasından sonra başlar (tarayıcı autoplay kurallarına uygun).
- **Fare kilidi** ayarlarında: izin verilmeyen/sandbox'lı iframe'lerde oyun otomatik olarak
  **SERBEST BAKIŞ MODU**'na geçer (fare ile nişan + ok tuşlarıyla dönüş), yani oynanamaz kalmaz.
- **iframe boyutu değişirse** `ResizeObserver` ile anında yeniden ölçeklenir.
- Ayarlar, oyuncu adı ve dil `localStorage`'da saklanır (her oyuncu kendi tarayıcısında).

## Multiplayer hakkında (yayın açıklamasına yazabilirsin)
- Oyun **host-otoriter**: sunucuyu kuran oyuncunun tarayıcısı botları/raundu/ekonomiyi işletir, diğerleri 20 Hz snapshot alır.
- **Aynı tarayıcıda iki sekme** açarak multiplayer'ı hemen test edebilirsin: bir sekmede
  *MULTIPLAYER → HOST A SERVER*, diğerinde *PUBLIC SERVERS* listesinde görünür → JOIN.
- **Farklı bilgisayarlar (sunucusuz)**: MULTIPLAYER → **DOĞRUDAN BAĞLANTI** sekmesi. Hiçbir şey
  çalıştırmadan, davet kodu → cevap kodu alışverişiyle eşten-eşe bağlanırsınız (WebRTC). Detay: MULTIPLAYER.md.
- **Farklı bilgisayarlar (otomatik liste / 3+ oyuncu)** için WebSocket röle gerekir: `npm install ws && node server/relay.mjs`
  (projeye dahil, oda bazlı yönlendirme yapar). Ayrıntılı adımlar, URL tablosu, tünel ve VPS
  kurulumu: **MULTIPLAYER.md**. Önemli: itch.io https olduğu için röle **wss://** olmalıdır,
  yoksa tarayıcı `ws://` bağlantısını engeller.
- Multiplayer **saf PvP**: bot yok. Özel odalar kod ile korunur, kod ağ üzerinde hash'lenerek dolaşır.

## Yayın metni için kısa özet
Inhibitor, tarayıcıda çalışan taktiksel bir FPS: 6 harita, 16 silah, 3 bomba türü, satın alma ekonomisi,
radar, skor tablosu, İngilizce/Türkçe dil desteği, tek oyunculu 5v5 bot maçı ve **host-otoriter multiplayer**
(public sunucu listesi + kodlu özel odalar, maç sonrası harita oylaması).
