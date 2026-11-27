# ANON

ANON, iki kişiyi kimlik ve kalıcı profil baskısı olmadan ortak ilgi alanları üzerinden rastgele eşleştiren mobil sohbet uygulaması prototipidir. Amaç, "bir yabancıyla o anın sohbeti" hissini güvenli, sade ve mobil-öncelikli bir deneyimde sunmaktır.

## Teknoloji

- Expo SDK 58, React Native ve TypeScript
- Expo Router ile dosya tabanlı yönlendirme
- Supabase: anonim kimlik doğrulama, PostgreSQL/RLS ve Realtime
- iOS, Android ve web hedefleri

## Hızlı başlangıç

### Gereksinimler

- Node.js 20 veya üzeri
- npm
- Expo Go (fiziksel cihazda çalıştırmak için) veya Android/iOS emülatörü
- Anonim oturum açması etkin bir Supabase projesi

### Kurulum ve çalıştırma

```bash
git clone <depo-adresi>
cd anon
npm install
npx expo start
```

Expo geliştirme sunucusu açıldıktan sonra terminalden Android, iOS veya web seçeneğini kullanın. Fiziksel cihaz için Expo Go ile terminalde gösterilen QR kodu okutulabilir.

Sık kullanılan komutlar:

```bash
npm run lint
npx tsc --noEmit
npm run android
npm run ios
npm run web
```

## Ortam değişkenleri ve Supabase

`.env.local` bu depo için **bilinçli olarak sürüm kontrolüne dahil edilmiştir**; ortak geliştiricinin uygulamayı doğrudan açabilmesi amaçlanır. Dosyada yalnızca Expo istemcisinde kullanılabilen Supabase URL'i ve publishable key bulunmalıdır. Service-role key, kişisel erişim anahtarı veya başka bir gizli değer kesinlikle eklenmemelidir.

Gerekli değişkenler:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://<proje-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_KEY=sb_publishable_<anahtar>
```

Depo bir gün public yapılırsa bu anahtarları hemen yenileyin ve `.env.local` dosyasını Git geçmişinden kaldırın. Ayrıca Supabase Dashboard'da **Authentication → Providers → Anonymous** seçeneğinin açık olduğundan emin olun.

Veritabanı şeması ve uygulama notları için [supabase/README.md](./supabase/README.md) dosyasını okuyun. `supabase/migrations/` altındaki SQL dosyaları uygulamadan otomatik çalışmaz; hedef Supabase projesine ayrıca uygulanmalıdır.

## Uygulama akışı

1. Açılış ekranı Supabase üzerinde anonim bir oturum başlatır.
2. Her anonim kullanıcı için veritabanı tetikleyicisi bir profil oluşturur; uygulama profil için rastgele görünen ad üretir.
3. Kullanıcı keşif ekranından ilgi alanlarını seçer ve rastgele eşleşme kuyruğuna katılır.
4. Sunucu tarafı RPC eşleşmeyi oluşturur; istemci Realtime üzerinden durum değişikliğini dinler.
5. Eşleşme hazır olduğunda kullanıcı sohbet ekranına geçer; ayrılma ve eşleşme süresi mekanizmaları RPC ile yönetilir.

## Mevcut durum

Tamamlananlar:

- Expo Router ekranları: karşılama, keşfet, eşleşme, sohbet ve ayarlar
- Supabase anonim giriş ve profil hazırlama akışı
- İlgi alanı seçimi ve Realtime destekli rastgele eşleşme yaşam döngüsü
- Eşleşmeye katılma, iptal, aktif eşleşmeyi yenileme ve sohbetten ayrılma için istemci RPC katmanı
- Supabase şema/RLS migration'ları ve eşleşme migration hotfix'leri
- Mobil odaklı tasarım sistemi ve temel erişilebilirlik etiketleri

Henüz gerçek ürün kapsamına alınmayan veya demo olanlar:

- Sohbet mesajları ekranda örnek verilerle başlar; kalıcı mesaj gönderme/alma henüz bağlı değil.
- Fotoğraf ve sesli not düğmeleri yalnızca arayüz demosudur; medya seçme, kayıt, yükleme ve oynatma yoktur.
- Eşleşme, RLS ve Realtime akışları gerçek Supabase projesinde iki ayrı cihaz/oturumla uçtan uca doğrulanmalıdır.
- Bildirimler, engelleme/şikâyet kullanıcı arayüzü, moderasyon akışı, profil düzenleme ve hata/analitik kapsamı tamamlanmadı.
- Otomatik uçtan uca testler ve CI henüz kurulmadı; `scripts/phase4-lifecycle.test.mjs` mevcut eşleşme yaşam döngüsü için yardımcı kontroldür.

## Önerilen devam planı

1. Migration'ları test Supabase projesinde sırasıyla uygulayın; iki anonim kullanıcıyla RLS ve eşleşme senaryolarını doğrulayın.
2. `messages` tablosu, üyelik kontrolleri ve Realtime ile kalıcı sohbeti bağlayın.
3. Medya yükleme/kayıt için uygun Expo modüllerini ekleyin ve Supabase Storage politikalarını tasarlayın.
4. Engelleme, raporlama ve moderasyon ekranlarını ekleyin; abuse/rate-limit kontrollerini sunucu tarafında güçlendirin.
5. Birim, entegrasyon ve cihaz testleri ile CI kurun; ardından EAS development/production build profillerini ekleyin.

## Proje yapısı

```text
src/app/              Expo Router ekranları
src/components/anon/  Paylaşılan tasarım bileşenleri
src/providers/        Kimlik ve profil bağlamları
src/lib/              Supabase istemcisi ve eşleşme API'si
src/constants/        Tasarım token'ları
supabase/migrations/  Manuel uygulanacak veritabanı migration'ları
```

## Güvenlik notu

Bu proje anonim bir sosyal deneyim hedeflediği için istemci tarafına güvenilmez: eşleşme, sohbet üyeliği, engelleme ve moderasyon kuralları Supabase RLS/RPC veya başka sunucu tarafı kontrollerle uygulanmalıdır. Her değişikliği önce üretim dışı bir Supabase projesinde deneyin.
