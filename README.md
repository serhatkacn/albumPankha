<p align="center"><img src="web/icons/icon-512.png" alt="AlbumLog" width="120"></p>

<h1 align="center">AlbumLog</h1>

Arkadaş grubu için haftalık albüm dinleme takibi. Herkes hafta başında o hafta dinleyeceği albümleri planlar, hafta boyunca dinleyip işaretler, hafta bitince karne kendiliğinden yayınlanır.

**Uygulama:** https://serhatkacn.github.io/albumPankha/

---

## Telefona uygulama olarak ekle

Bir kez ekleyince ana ekranda simgesiyle durur, tam ekran açılır; tarayıcıya girmen gerekmez.

**iPhone (Safari ile aç, Chrome'da olmaz):**
1. Linki **Safari**'de aç.
2. Alttaki **Paylaş** düğmesine dokun (yukarı ok çıkan kare).
3. Listeyi kaydırıp **Ana Ekrana Ekle**'ye dokun.
4. Sağ üstte **Ekle**. Ana ekranda **AlbumLog** simgesi belirir.

**Android (Chrome):**
1. Linki **Chrome**'da aç.
2. Sağ üstteki **⋮** menüsüne dokun.
3. **Uygulamayı yükle** ya da **Ana ekrana ekle**'yi seç, onayla.

Uygulama güncellenince yeni hâli için uygulamayı tamamen kapatıp (uygulama değiştiriciden yukarı kaydır) yeniden açman yeter.

## İlk giriş

1. Listeden adını seç.
2. İlk girişte kendine bir şifre belirle (en az 4 karakter). Sonraki girişlerde bu şifreyi kullanırsın.
3. Şifreni unutursan grup yöneticisine söyle, sıfırlasın.

## Hafta nasıl işler

| Ne zaman | Ne olur |
|---|---|
| Pazartesi → Perşembe 00:00 | **[PLAN AÇIK]** O hafta dinleyeceğin albümleri ekle. Hedefin = planladığın albüm sayısı. |
| Perşembe 00:00 | Plan kilitlenir, hedef donar. Bundan sonra eklediğin albümler **bonus** sayılır. |
| Pazar 23:59 | Dinleme haftası biter. |
| Pazartesi 23:59 | Geçen haftanın albümlerini **done** işaretlemek için son an. |
| Salı 00:00 | Karne yayınlanır, bir daha değişmez. |

**Albüm eklemek:** Spotify ya da Apple Music'te albümü aç → Paylaş → Bağlantıyı kopyala → uygulamada **+ ALBÜM EKLE** (kilitten sonra **+ BONUS ALBÜM**) → linki yapıştır. Kapak, sanatçı, tür, yıl ve parça sayısı kendiliğinden gelir.

**Bitirince:** albüm kartına dokun → **done**. Puan (5 yıldız, buçuklu: yıldızın sol yarısına dokunmak buçuk verir) ve favori parça isteğe bağlı.

**Karnede:**
- 🏆 En çok bitiren: plan içi + bonus toplamı
- 🎯 Hedefi en iyi tutturan: bitirdiğin / hedefin (eşitlikte büyük hedef kazanır)
- 😅 Kaçıranlar: hedefini tutturamayanlar ve plan yapmayanlar
- 💿 Haftanın albümü: o hafta en çok kişinin bitirdiği albüm

**Sekmeler:** HAFTA (bu haftanın planı ve ekip), SONUÇ (karneler, WhatsApp'ta paylaş), ARŞİV (herkesin tüm kayıtları, arama, filtre, sıralama).

---

## Yönetici notları

Her şey Google Sheet'te durur. Sheet'teki **Nasıl Çalışır** sekmesinde her sekmenin açıklaması var.

### Arkadaş eklemek
**Users** sekmesinde alta bir satır ekle:

| sütun | ne yazılır |
|---|---|
| name | Adı (uygulamada böyle görünür) |
| platform | `Spotify` ya da `Apple Music` |
| active | `Yes` (ayrılan biri için `No`, kayıtları silinmez) |
| joined_week | İsteğe bağlı, ör. `50/26` |
| total_logs | Boş bırak (formül) |
| password_hash | Boş bırak, kişi ilk girişte şifresini belirler |

### Şifre sıfırlamak
Users'ta o kişinin **password_hash** hücresini boşalt. Bir sonraki girişte yeni şifre belirler.

### Takvimi değiştirmek
**Settings** sekmesindeki değerler `gün saat` biçimindedir. Gün 1 = haftanın pazartesisi, 7 = pazar, 8 = ertesi pazartesi, 9 = ertesi salı. Ör. plan kilidini çarşamba öğlene almak için `plan_lock` = `3 12:00`.

### Dokunulmaması gerekenler
- Gri başlıklı sütunlar formüldür; altlarına elle yazma.
- Results ve Weeks'i uygulama yazar.

---

## Kurulum (bir kez yapılır)

```
PWA (web/, GitHub Pages) ──fetch──▶ Apps Script Web App (apps-script/Code.gs) ──▶ Google Sheet
                                              │
                                              └──▶ iTunes / Spotify (albüm bilgisi)
```

1. **Arka uç:** Sheet'te Uzantılar → Apps Script. `apps-script/Code.gs`'in tamamını yapıştır, kaydet.
2. **Tetikleyici:** Üstteki işlev listesinden `setupTriggers`'ı seç → Çalıştır (izin isterse ver). Sol menüde ⏰ Tetikleyiciler'de `tick`, 15 dakikada bir görünmeli. Kilit ve karne bununla çalışır.
3. **Yayın:** Dağıt → Yeni dağıtım → Web uygulaması; "Şu kullanıcı olarak çalıştır: Ben", "Erişimi olanlar: Herkes". Çıkan `/exec` linki `web/api.js` içindeki `API_URL`'dir.
4. **Kod değişince:** Code.gs'i yeniden yapıştır → Dağıt → Dağıtımları yönet → ✏️ → Sürüm: Yeni sürüm → Dağıt. (Link aynı kalır.)
5. **Spotify (isteğe bağlı):** Proje Ayarları → Komut dosyası özellikleri'ne `SPOTIFY_CLIENT_ID` ve `SPOTIFY_CLIENT_SECRET`. Bunlar asla repoya girmez. Olmadan da çalışır; yalnızca Apple linkinden Spotify linki bulunamaz.
6. **Ön yüz:** `web/` klasörü `main`'e push edilince GitHub Actions ile Pages'e yayınlanır. web/ dosyaları değişince `web/sw.js`'teki `CACHE` sürümünü artır.

## Geliştirme

| komut | ne yapar |
|---|---|
| `node tools/dev/server.js` | Uygulamayı sahte sheet ile çalıştırır: http://localhost:8787/index.html?api=/api |
| `node tools/dev/test-backend.js` | Code.gs'i sahte ortamda uçtan uca test eder |
| `node tools/dev/test-enrich.js` | Linkten doldurmayı gerçek iTunes/Spotify ile dener |
| `node tools/make-icons.js` | Uygulama simgelerini yeniden çizer |
