# AlbumLog: Haftalık Müzik Accountability

Arkadaş grubu için albüm dinleme takip uygulaması. Herkes hafta başında o hafta dinleyeceği albümleri planlar, hafta boyunca dinler, hafta bitince sonuçlar otomatik yayınlanır.

Proje sahibi ilk kez "vibecoding" yapıyor: her adımı küçük tut, her adımın sonunda neyi nasıl test edeceğini adım adım anlat, ekran ekran tarif et. Arayüz metinleri ve açıklamalar Türkçe.

## Mimari

Referans proje: https://github.com/Sametcan-Yuzlu/FitLog (aynı yapı, oradan uyarlanacak).

```
PWA (web/, build adımı yok, GitHub Pages)
   │  fetch + ortak secret
   ▼
Apps Script Web App (apps-script/Code.gs) ── Google Sheet
   │  UrlFetchApp
   ▼
iTunes Lookup/Search API · Spotify Web API (yalnızca UPC için) · Odesli (song.link)
```

- Ön yüz: düz HTML/CSS/JS, `sw.js` ile çevrimdışı çalışma, ana ekrana eklenebilir. FitLog'daki `web/` yapısını örnek al.
- Veritabanı değişebilsin diye ön yüz yalnızca `web/api.js` üzerinden konuşur (`meta`, `getWeek`, `setGoal`/plan işlemleri, `addLog`, `updateLog`, `enrich`, `getResults`, `getArchive`). Supabase vb. geçişte yalnızca bu dosya değişir.
- Giriş: kişiye özel şifre (ortak `SECRET` yok). Kullanıcı listeden adını seçer, ilk girişte kendi şifresini belirler (en az 4 karakter). Şifre `Users.password_hash`'te tuzlu SHA-256 olarak durur. Sunucu `token` döner (HMAC, anahtar Script Properties'te `TOKEN_KEY`, kendiliğinden oluşur); uygulama `user` + `token`'ı saklar ve her istekte gönderir. Şifre unutulursa `password_hash` hücresi boşaltılır. Giriş istemeyen istekler: `users`, `login`, `setPassword`.
- Sütunlar başlık adına göre bulunur (FitLog `table_()` gibi). Formül sütunlarına (aşağıda) asla yazma.

## Google Sheet (şema v4)

- ID: `1lYe1iBL05Jp71MwDK8TLk3DPRftIYGxIlZRBythU-CM`
- Saat dilimi Europe/Istanbul, locale en_US (formüllerdeki `{"başlık";ARRAYFORMULA(...)}` dizileri için gerekli).
- Başlıklar 1. satırda. Gri başlıklı sütunlar formül, uyarılı korumalı. Formüller başlık hücresindeki tek bir `ARRAYFORMULA`; altındaki hücrelere yazılırsa formül bozulur (`writeCells_` bunu engeller).

| Sekme | Sütunlar |
|---|---|
| Logs | log_id, user, week, status, in_plan, album, artist, genre, rating, fav_track, notes, link, apple_url, spotify_url, artwork_url, release_year, track_count, listened_date, created_at, updated_at, **week_start** (formül), **rating_score** (formül) |
| Goals | goal_id, week, user, status (Open/Locked), target, created_at, locked_at, **planned_now** (formül) |
| Results | week, user, target, done_in_plan, bonus, total_done, pct, hit, published_at |
| Weeks | week, album_of_week, artist, finishers, tie_count, most_done, best_hit, missed, no_goal, published_at |
| Users | name, platform (Spotify/Apple Music), active, joined_week, **total_logs** (formül), password_hash |
| Genres | genre, type (Apple/Custom), added_by, note, **used_count** (formül) |
| Ratings | rating_label (★★★½ gibi), score (0.5–5), **count** (formül) |
| Settings | key, value, description |

- `week`: metin, `WW/YY` (ör. `50/26`), ISO haftası, hafta pazartesi başlar. Sheets'e yazarken metin olarak yaz (sütun TEXT biçiminde; gerekirse başına `'`).
- `log_id`: `LOG-0001` biçimi, `goal_id`: `GOAL-0001`.
- `status`: Planned → Listening → Done / Skipped. `in_plan`: Yes = haftanın planındaki albüm, No = bonus.
- Logs'taki ilk 4 satır örnek veridir.

## Haftanın kuralları (Settings'ten okunur, koda gömülmez)

Settings değerleri `gün saat` biçiminde; gün 1 = haftanın pazartesisi, 7 = pazar, 8 = ertesi pazartesi, 9 = ertesi salı.

| key | varsayılan | anlamı |
|---|---|---|
| timezone | Europe/Istanbul | |
| plan_lock | 4 00:00 | Bu ana kadar plan (albüm listesi) serbestçe değişir. Sonra kilitlenir, uygulama da değiştiremez (sunucu tarafında uygulanır). |
| listen_end | 7 23:59 | Dinleme haftası biter. |
| mark_deadline | 8 23:59 | Geçen haftanın albümlerini Done işaretlemek için son an. |
| publish | 9 00:00 | Karne hesaplanır, Results ve Weeks'e yazılır, bir daha değişmez. |
| max_albums | 30 | Bir haftaya planlanabilecek en fazla albüm. |

- Hedef = o haftaya planlanan (in_plan = Yes) albüm sayısı. Ayrı sayı girilmez. Kilit anında Goals.target'a dondurulur.
- Done saymak için puan zorunlu değil.
- Puan Letterboxd gibi: 5 yıldız, buçuklu (0.5–5). Logs.rating'de sayı durur. Sunucu eski ifade ("dinlenir") gelirse Ratings'teki score'una çevirir.
- Plan dışı bitirilen albüm bonus: hedefi etkilemez, "en çok bitiren"e sayılır.
- Geçmişe dönük kayıt her zaman serbest ama yayınlanmış karneyi değiştirmez (yalnızca arşiv/istatistikte görünür). Albüm, ait olduğu haftaya sayılır; uygulama gelecekteki tarihlerde ve hafta dışına düşen tarihlerde uyarır.
- Kilitleme ve yayınlama Apps Script zamanlanmış tetikleyicileriyle (time-driven trigger) yapılır; tetikleyici sık çalışıp Settings'teki anı kontrol eder.

## Haftalık sonuç ilanı (otomatik)

- 🏆 En çok bitiren: plan içi + bonus Done toplamı.
- 🎯 Hedefi en iyi tutturan: done_in_plan / target. Eşitlikte büyük hedef kazanır.
- 😅 Kaçıranlar: hedefi tutturamayanlar + hedef girmeyenler. Düz yazılır (ör. "Deniz (1/3)"), şakacı cümle YOK.
- 💿 Haftanın albümü: o hafta en çok kişinin Done yaptığı albüm. Eşitlikte eşit olanlardan rastgele biri; seçim yayın anında bir kez yapılır ve Weeks'e yazılır.
- Sonuç ekranında WhatsApp grubu için "Paylaş" düğmesi (Web Share API).
- En yüksek puanlı albüm ödülü YOK.

## Metadata (linkten otomatik doldurma)

- Tek kaynak iTunes/Apple kataloğu: album, artist, genre (`primaryGenreName`), artwork, release_year, track_count, parça listesi (fav_track için açılır liste).
- Apple Music linki → albüm ID → `itunes.apple.com/lookup?id=…&entity=song`.
- Spotify linki → Spotify Web API'den albümün UPC'si (`external_ids.upc`) → `itunes.apple.com/lookup?upc=…`. Spotify kimlik bilgileri yoksa ya da çalışmazsa: Spotify oEmbed + herkese açık albüm sayfasının og: etiketleri (ad, sanatçı, yıl, parça sayısı) → iTunes Search ile ad+sanatçı eşleştirme (`bestMatch_`).
- enrich sonuçları CacheService'te 6 saat saklanır. Parça listesi sheet'e yazılmaz; detay ekranı gerektiğinde enrich'i yeniden çağırır.
- Odesli (song.link) herkese açık API'si 2026'da kapandı (`PUBLIC_API_ACCESS_DEPRECATED`), kullanılmaz. Diğer platformun linki: Spotify linkinde Apple, UPC ya da adla iTunes aramasıyla; Apple linkinde Spotify, Spotify Search API ile (yalnızca kimlik bilgisi varsa). Bulunamazsa ön yüz o platformda arama linki gösterir. Kullanıcıya kendi platformundaki link gösterilir (Users.platform).
- Tür: Apple'ın verdiği tür adı aynen yazılır, sadeleştirme/eşleme YOK. Genres'te olmayan yeni bir tür gelirse type = Apple ile listeye eklenir.
- Spotify Client ID/Secret Apps Script'in Script Properties'inde durur; asla repoya ya da ön yüze girmez. Hesap sahibinde Premium var (2026 Development Mode şartı).

## Ekranlar (alt menüde 3 sekme)

1. 🎧 **Bu Hafta:** aşamaya göre değişir (Planla / Dinle / Son işaretleme). Link yapıştır → kapaklı kart. Karta dokun → Done; isteğe bağlı puan: 5 yıldızlı seçici (yarım yıldız = sol yarı, kaydırarak seçilir, aynı puana tekrar dokununca silinir), kartta ★★★½ yazar. Favori parça, linkten gelen parça listesinden seçilir. Üstte herkesin ilerlemesi (Deniz 2/3).
2. 📢 **Sonuçlar:** varsayılan geçen hafta; hafta seçiciyle eski karneler; Paylaş düğmesi.
3. 📚 **Arşiv:** herkesin tüm kayıtları; kapak grid ↔ liste; arama kutusu (albüm/sanatçı).
   - Sırala (artan/azalan): dinleme tarihi, kayıt tarihi (created_at), hafta, puan, çıkış yılı, albüm A-Z, sanatçı A-Z, tür.
   - Filtre: kişi, tür, durum, plan içi/bonus, puan (en az X yıldız: ★5, ★4+ … ★1+, puansız), hafta aralığı, dinleme tarihi aralığı, çıkış yılı aralığı.
   - Filtre ve sıralama tarayıcıda yapılır (getArchive tüm kayıtları bir kez getirir); seçimler hatırlanır. Aktif filtreler silinebilir etiket olarak üstte görünür.
   - Bu Hafta ekranındaki kartlar da sıralanabilir (eklenme, sanatçı, durum).
   - Her kayıtta kayıt tarihi (created_at) ve dinleme tarihi (listened_date) görünür.
   - Aynı albüm farklı haftalarda ayrı kayıttır; eski kayıt kendiliğinden değiştirilmez (bir hafta bıraktı, sonra bitirdi ikisi de görünür). Albüm detayında o albümün kişideki geçmişi listelenir (ör. 49/26 bıraktı · 51/26 done).

Tasarım: koyu tema, büyük kapaklar, zorunlu alan yalnızca link, "heves kırmayan" sade akış. Kodlamadan önce ekranların taslağını göster.

Görsel stil referansı: https://punktirha.com.tr (terminal + VHS havası; logo/içerik kopyalanmaz, yalnızca stil):
- Zemin `#0a0a0c`, üst bar `#121216`, kart `#111` + `1px solid #333`, radius 4–8px.
- Yazı tipi JetBrains Mono (Google Fonts), her yerde monospace.
- Neon yeşil `#00ff66` (vurgu, Done, ilerleme; hafif `text-shadow`/`box-shadow` parıltı), sarı `#ffea00` (başlık, sanatçı adı), soluk gri `#8a8a9e` (ikincil bilgi).
- Bilgi kutuları yeşil kesikli çerçeve (`1px dashed`), etiketler `[PLAN AÇIK]`, eylemler `> ...` biçiminde.
- Alt menü VHS kaset çalar düğmeleri gibi (seçili olan yeşil çerçeveli).
- Albüm kartında kapak + albüm + sanatçı + yıl · tür + parça sayısı; detayda ayrıca aynı albümü dinleyen arkadaşlar.

## Geliştirme araçları (yayına girmez)

- `node tools/dev/test-backend.js`: Code.gs'i sahte Apps Script ortamında uçtan uca test eder (gerçek sheet'e dokunmaz).
- `node tools/dev/test-enrich.js`: linkten doldurmayı gerçek iTunes/Spotify'a giderek test eder (Spotify API için `SPOTIFY_CLIENT_ID`/`SPOTIFY_CLIENT_SECRET` ortam değişkenleri).
- `node tools/dev/server.js`: web/'i sunar, `/api`'yi sahte sheet üzerinde Code.gs ile cevaplar. Aç: `http://localhost:8787/index.html?api=/api` (`?api=` sekme kapanana kadar hatırlanır). `/__time?t=ISO&tick=1` sahte saati ayarlar ve tetikleyiciyi çalıştırır, `/__sheet` sahte sheet'i gösterir.
- `node tools/make-icons.js`: web/icons/ simgelerini yeniden çizer.
- Canlı /exec linki `web/api.js` içindeki `API_URL`'de.
- web/ dosyaları değişince `web/sw.js`'teki `CACHE` sürümünü artır, yoksa telefonlar eski dosyayı gösterebilir.

## Yol haritası

- [x] Adım 1: Sheet şema v4
- [x] Adım 2: Apps Script arka ucu (okuma/yazma uç noktaları, Settings okuma, kilit ve yayın tetikleyicileri). Kullanıcı Code.gs'i sheet'e yapıştırıp Deploy eder (FitLog README'deki adımlar). Test: `/exec` linki "ok" döner.
- [x] Adım 3: PWA MVP (Bu Hafta ekranı, elle albüm girişi) + GitHub Pages yayını
- [x] Adım 4: Linkten otomatik doldurma (iTunes, Spotify UPC, Odesli)
- [x] Adım 5: Sonuçlar ve Arşiv ekranları, Paylaş
- [ ] Adım 6: README, arkadaşları dahil etme

Her adımdan sonra commit at, kullanıcı test etmeden bir sonraki adıma geçme.
