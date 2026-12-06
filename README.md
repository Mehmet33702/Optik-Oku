# Optik Oku v1.5.0

Çevrimdışı optik form üretici, cevap anahtarı tanımlayıcı ve kamera/dosya tabanlı optik okuyucu (Web + GitHub Pages + Android APK).

## Klasör Yapısı
- `index.html`, `style.css`, `app.js`, `icon.svg`: Uygulamanın ana web dosyaları (doğrudan kök dizinde yer alır; GitHub Pages ile doğrudan yayınlanabilir).
- `.github/workflows/build-apk.yml`: GitHub Actions üzerinden Android `.apk` derleyen iş akışı.
- `android-extras/`: Android kamera izni, İndirilenler klasörüne dosya kaydetme köprüsü ve Adaptive Icon XML dosyaları.
- `capacitor.config.json` & `package.json`: Capacitor Android derleme ayarları.

## GitHub Actions ile APK Derleme
1. Bu klasördeki tüm dosyaları GitHub deponuzun kök dizinine yükleyin (`.github/workflows/build-apk.yml` dahil).
2. GitHub deponuzda **Actions** sekmesine girin.
3. **Android APK Derle** iş akışını çalıştırın (veya `main` dalına push yapın).
4. Derleme tamamlandığında **Artifacts** bölümünden `Optik-Oku-v1.5.0-debug` dosyasını indirip Android cihazınıza kurun.
## Mini (20) 4 Şıklı Form Kullanımı
- Üst kontrol çubuğundan **Tür: Mini (20)** ve **Şık: 4** seçerek 20 soruluk, **A–B–C–D** 4 şıklı mini formu anında üretebilir, PDF/PNG olarak indirebilir, cevap anahtarı oluşturabilir ve kamera/dosya ile okuyabilirsiniz.
