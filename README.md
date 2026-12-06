# Faktly web sitesi

Faktly uygulamasının 8 dilli tanıtım sitesi ve tarayıcıda çalışan ücretsiz
ödeme QR kodu araçları (SEPA/GiroCode, Pix, UPI). Amaç: Google aramasından
ziyaretçi getirip Play Store'a yönlendirmek.

- Sunucu yok, çerez yok, izleme yok. QR kodları ziyaretçinin tarayıcısında
  oluşturulur; girilen hiçbir bilgi bir yere gönderilmez.
- Play Store bağlantıları UTM etiketlidir: Play Console → Kullanıcı
  edinme raporlarında `utm_source=website` olarak görünür
  (`utm_medium` hangi düğme, `utm_campaign` hangi dil).

## Klasörler

| Yol | İçerik |
|---|---|
| `content/<dil>.py` | Sayfa metinleri, dil başına bir dosya |
| `src/assets/` | `qr.js` (QR kodlayıcı), `pay.js` (ödeme kodları), `tool.js`, `site.js`, `style.css` |
| `src/img/` | Mağaza görsellerinden üretilen ekran görüntüleri ve simgeler |
| `build.py` | Siteyi `docs/` klasörüne üretir |
| `docs/` | Yayınlanan site (GitHub Pages bu klasörü sunar) |
| `tests/` | QR ve ödeme kodu testleri, site denetimi |

## Değiştirip yeniden üretmek

```bash
python3 build.py
```

```bash
python3 tests/check_site.py
```

Ekran görüntüleri `../faktly/store/graphics` klasöründen alınır; uygulamanın
mağaza görselleri değişince `python3 build.py` yeterli. Site adresi
değişirse (ör. kendi alan adı):

```bash
SITE_BASE=https://faktly.app/ python3 build.py
```

## Testler

`pay.js`, uygulamadaki `lib/services/pay_qr.dart` ile aynı kodları üretir.
Tek bilinçli fark: UPI'de boşluk `%20` olarak yazılır (uygulama `+` yazar).

```bash
node tests/qr_roundtrip.cjs /tmp/codes.json && python3 tests/render.py /tmp/codes.json /tmp/png
```

`tests/decode_qr.swift` üretilen PNG'leri macOS'un QR okuyucusuyla çözer
(`swiftc -O tests/decode_qr.swift -o /tmp/decode && /tmp/decode /tmp/png/*.png`).
Son çalıştırmada QR sürüm 1–40 ve 8 maskenin hepsi doğru okundu; ödeme
kodları uygulamanın Dart koduyla 12 örnekte birebir aynı çıktı.

## Yayınlama (GitHub Pages)

1. GitHub'da `faktly` adlı herkese açık bir depo oluştur ve bu klasörü gönder.
2. Depo → Settings → Pages → Source: "Deploy from a branch", Branch:
   `main`, klasör: `/docs`.
3. Site birkaç dakika içinde `https://mustafa-ozkartal.github.io/faktly/`
   adresinde açılır.
4. Google Search Console'a siteyi ekle ve `sitemap.xml` adresini gönder.
5. Play Console → Mağaza ayarları → Web sitesi alanına site adresini yaz.
