# Optik Oku v1.5.0

Çevrimdışı optik form üretici, cevap anahtarı tanımlayıcı ve kamera/dosya tabanlı optik okuyucu (Web + GitHub Pages + Android APK).

## Son Kullanıcı İçin Kısa Kullanım Rehberi
1. **Form Hazırla:** Üst çubuktan form türünü (**Tam sayfa** veya **Mini (20)**), soru sayısını (**20, 50, 100**), şık sayısını (**4** veya **5**) ve alan oranını seçin. İsterseniz **Üst Başlık ve Sınav Bilgileri** ile **Optik Form Önizlemesi** bölümlerini ok simgesine basarak açıp düzenleyebilir; **PDF İndir (A4)**, **PNG İndir**, **Panoya Kopyala** veya **Yazdır** ile kağıdı alabilirsiniz. Yazdırırken ölçeği **%100 / Gerçek boyut** seçin ve köşelerdeki siyah karelerin kesilmemesine dikkat edin.
2. **Cevap Anahtarı:** **Cevap Anahtarı** sekmesine geçin. **Cevap Anahtarı Soruları** bölümünü ok simgesine basarak açıp doğru şıkları elle işaretleyebilir veya **Kamerayla Anahtar Oku** / **PDF / Görsel Seç** ile doldurulmuş anahtar formu okutabilirsiniz.
3. **Oku ve Puanla:** **Oku ve Puanla** sekmesinden **Kamerayla Kağıt Oku** veya **PDF / Görsel Seç** ile öğrenci kağıtlarını okutun. Yanlış götürme kuralını seçin, hatalı okunan sorularda şık etiketlerine dokunarak düzeltme yapın ve sonuçları **CSV Dışa Aktar** ile kaydedin.
4. **Çevrimdışı ve Gizlilik:** Tüm işlemler cihazınızda çevrimdışı gerçekleşir; verileriniz sunuculara gönderilmez. Ayar ve cevap anahtarlarınızı sürüm menüsünden JSON olarak yedekleyip geri yükleyebilirsiniz.

## Mini (20) 4 Şıklı Form Kullanımı
- Üst kontrol çubuğundan **Tür: Mini (20)** ve **Şık: 4** seçerek 20 soruluk, **A–B–C–D** 4 şıklı mini formu anında üretebilir, PDF/PNG olarak indirebilir, cevap anahtarı oluşturabilir ve kamera/dosya ile okuyabilirsiniz.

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
