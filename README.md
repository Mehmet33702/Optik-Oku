# Optik Oku v2.4.2
https://mehmet33702.github.io/Optik-Oku/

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
4. Derleme tamamlandığında **Artifacts** bölümünden `Optik-Oku-v2.4.2-debug` dosyasını indirip Android cihazınıza kurun.
