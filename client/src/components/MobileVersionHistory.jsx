import React, { useState, useMemo } from 'react';
import {
    History,
    Smartphone,
    GitCommit,
    Package,
    Download,
    CheckCircle2,
    Sparkles,
    Cpu,
    Calendar,
    Search,
    Copy,
    Check,
    ChevronDown,
    ChevronUp,
    Zap,
    ShieldCheck,
    Tag,
    Layers,
    FileText,
    ArrowUpRight,
    SlidersHorizontal,
    FileCode,
    Share2
} from 'lucide-react';
import './MobileVersionHistory.css';

// --------------------------------------------------------------------------
// TÜM MOBİL DERLEME VE SÜRÜM GEÇMİŞİ VERİTABANI (v2.0.0 -> v2.7.1)
// --------------------------------------------------------------------------
export const MOBILE_VERSIONS_DATA = [
    {
        version: 'v2.7.1',
        versionCode: 272,
        releaseDate: '23 Aralık 2026',
        commitHash: 'HEAD',
        status: 'active',
        title: 'Canlı Oda Davetlerinde Native Reddet Butonu & 10 Dakikalık Davet Koruması, Senkronize Oda Davet Geri Sayımı ve Modern Çerçeveli "Portalları Keşfet!" Yönlendirmesi',
        summary: 'Oxypace Android 2.7.1 sürümüyle canlı oda davet bildirimleri yerel Android seviyesinde güçlendirildi. Gelen görüntülü/sesli oda davet bildirimlerine doğrudan "Reddet" aksiyon butonu eklendi; daveti reddeden kullanıcıya 10 dakika boyunca başka kullanıcıların davet göndermesi engelleniyor. Canlı oda içindeki davet penceresinde gönderilen davetlerin geri sayımı tüm oda katılımcıları arasında gerçek zamanlı olarak senkronize edildi. Ayrıca "Portalları Keşfet!" yönlendirme etiketi yalnızca portal menü barı ekranında görünecek şekilde izole edilip neon efekt olmadan modern çerçeveli tasarıma taşındı; Keşfet butonu diğer sayfalarda renkli ve parlayan hareketli görünümünü koruyor.',
        category: 'feature',
        apkSize: '21.0 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Native Android Canlı Oda Davet "Reddet" Aksiyonu: Bildirim panelinden tek dokunuşla canlı oda davetini reddetme ve 10 dakikalık küresel davet engelleme koruması (CallActionReceiver & OxypaceMessagingService)',
            'Oda Geneli Senkronize Davet Geri Sayımı: Bir kullanıcıya gönderilen canlı oda davetinin bekleme sayacı odadaki tüm katılımcılarda eşzamanlı görünür, üst üste davet gönderimini engeller',
            'İzole & Modern "Portalları Keşfet!" Etiketi: Mesajlar, kanal akışı ve açılır alt pencerelerin (PortalInfoModal vb.) üzerinde asla çıkmaz; yalnızca portal menü ekranında modern çerçeveli kart olarak görünür',
            'Parlayan Renkli Keşfet Butonu & Platform İyileştirmeleri: Neon parıltı olmadan şık renk geçişli ve parıltılı Keşfet pusulası; ayrıca Web/Desktop canlı oda yüzen PiP ve R2 bulut medya yönetim altyapısıyla tam uyum'
        ],
        changes: [
            { type: 'feat', text: 'Native Davet Reddetme & 10 dk Koruma: CallActionReceiver.java, OxypaceMessagingService.java, voiceInviteManager.js, routes/voice.js, VoiceInviteBanner.jsx ve Notifications.jsx ile bildirimden reddetme ve 10 dakikalık küresel davet engeli eklendi.' },
            { type: 'feat', text: 'Senkronize Davet Geri Sayımı: useRoomInviteStates.js, VoiceChannel.jsx, ConferenceChannel.jsx ve GlobalVideoPIP.jsx ile oda genelinde ortak davet geri sayımı sağlandı.' },
            { type: 'ui', text: 'Modern Çerçeveli "Portalları Keşfet!" & İzolasyon: PortalSidebar.jsx/.css ile etiket yalnızca portal menü barına kilitlendi; mesajlar, kanal içi ve modal/bottom-sheet üzerinde görünmesi engellendi, neon gölge kaldırıldı.' }
        ],
        otaUpdates: [
            { version: '2.7.1-ota.3', date: '26 Aralık 2026', commit: 'HEAD', summary: 'Gönderi içindeki görsellere tıklanarak açılan tam ekran görüntüleyicide (LightboxModal) ve profil/portal görsel önizlemesinde cihaz geri tuşu / geri kaydırma hareketinin portal menüsüne çıkmak yerine yalnızca açık görseli kapatması sağlandı.' },
            { version: '2.7.1-ota.2', date: '25 Aralık 2026', commit: 'c51bb00', summary: 'Canlı görüntülü konuşma altyapısı tamamen yenilendi: Ölü genel TURN sunucusu kaldırılarak OCI Frankfurt üzerinde Oxypace’e özel dinamik HMAC-SHA1 Coturn TURN/TURNS sunucusuna geçildi; W3C Perfect Negotiation (makingOffer/ignoreOffer/rollback), 2 aşamalı kendini onaran ICE + sert bağlantı yenileme, yarışsız oda katılımı ve video oynatıcı kare kurtarma eklendi.' },
            { version: '2.7.1-ota.1', date: '23 Aralık 2026', commit: '004355c', summary: 'v2.7.1 (versionCode 272) imzalı taban derleme ve ilk uyumlu canlı OTA paketi.' }
        ],
        affectedFiles: [
            'android/app/build.gradle',
            'android/app/src/main/java/com/oxypace/app/CallActionReceiver.java',
            'android/app/src/main/java/com/oxypace/app/OxypaceMessagingService.java',
            'utils/voiceInviteManager.js',
            'routes/voice.js',
            'client/src/hooks/useRoomInviteStates.js',
            'client/src/components/VoiceInviteBanner.jsx',
            'client/src/components/PortalSidebar.jsx',
            'client/src/components/PortalSidebar.css'
        ],
        filesModified: 22
    },
    {
        version: 'v2.7.0',
        versionCode: 271,
        releaseDate: '19 Aralık 2026',
        commitHash: 'bd3a501',
        status: 'stable',
        title: 'Bağlantıyı Aç Bildirim Aksiyonu, Arka Plan Ses Süre Çizgisi & Başa Sar, Büyük Harici Dosya Paylaşımı, Gizli Portal Kartı & Dış Erişim Kontrolü',
        summary: 'Oxypace Android 2.7.0 ile cihaz bildirimleri ve harici paylaşım altyapısı baştan güçlendirildi. Bağlantılı portal post bildirimlerinde ham URL yerine doğrudan "Bağlantıyı Aç" aksiyon butonu eklendi. Arka planda sesli post dinlerken Android bildirim panelindeki süre çizgisi (seekbar) akıcı şekilde ilerleyip sürüklenebilir hale getirildi ve ses bittiğinde bildirim gizlenmeden "Başa Sar" tekrar oynatma butonuyla erişilebilir kaldı. Galeri veya diğer uygulamalardan paylaşılan büyük/uzun videolar ve dosyalar arka plan akışı ve parçalı okuma ile sorunsuz aktarılıyor. Ayrıca güvenlik soruları & eski adım adım tanıtım kaldırıldı; hareketli "Portalları Keşfet!" etiketi, hoşgeldin e-postası, silinmeyen mobil sürüm & canlı IP cihaz yüklülük takibi, kanal varsayılan bildirim ayarları, üye olunmayan gizli portalların her yerden kart penceresi olarak açılması ve gizli portal gönderilerinde sahip kontrollü dış erişim izni eklendi.',
        category: 'feature',
        apkSize: '21.0 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Bağlantılı Post Bildirimlerinde "Bağlantıyı Aç" Butonu: Ham URL metni temizlenir, doğrudan tarayıcıda veya uygulama içinde bağlantıyı açan native aksiyon butonu sunulur',
            'Arka Plan Ses Oynatıcı Süre Çizgisi & Başa Sar: Android bildirim panelinde akıcı seekbar kontrolü + ses bittiğinde bildirimin kapanmaması ve "Başa Sar" ikonu ile tek dokunuşta tekrar oynatma',
            'Büyük/Uzun Harici Paylaşım Desteği: Arka plan 128 KB akış kopyalama, güvenli dosya adı temizliği ve 2 MB parçalı native okuma ile uzun video ve büyük dosyalar sorunsuz aktarılır',
            'Gizli Portal Koruması, Dış Erişim İzni, Kanal Varsayılan Bildirimleri & Canlı Mobil Sürüm Takibi: Gizli portallarda asla hata ekranına yönlendirilmeden kart penceresi açılır; gönderi sahibi dilerse dış alıntı/bağlantı erişimini açabilir'
        ],
        changes: [
            { type: 'feat', text: 'Native Bağlantı Aksiyonu: OxypaceMessagingService.java ve portalNotificationService.js ile URL ayıklama + "Bağlantıyı Aç" bildirim butonu eklendi.' },
            { type: 'feat', text: 'Arka Plan Ses Bildirimi: MediaPlaybackService.java, MainActivity.java, ic_media_replay.xml, audioPlaybackManager.js ve PostAttachments.jsx ile akıcı seekbar ve bitişte "Başa Sar" butonu eklendi.' },
            { type: 'fix', text: 'Büyük Harici Dosya Paylaşımı: MainActivity.java (ShareTargetManager arka plan akış + readSharedFileChunk) ve Portal.jsx ile büyük/uzun video ve dosyaların eklenememe sorunu giderildi.' },
            { type: 'feat', text: 'Platform İyileştirmeleri: Güvenlik soruları ve eski tanıtım kaldırıldı; "Portalları Keşfet!" etiketi, hoşgeldin e-postası, silinmeyen mobil sürüm & canlı IP cihaz takibi, kanal varsayılan bildirimleri, gizli portal kartı modalı ve dış erişim izni eklendi.' }
        ],
        otaUpdates: [
            { version: '2.7.0-ota.4', date: '23 Aralık 2026', commit: '5542f66', summary: '"Portalları Keşfet!" etiketi yalnızca portal menü barı ekranına sınırlandırıldı; mesajlar, kanal akışı ve alt pencereler üzerinde çıkması engellendi, neon kaldırılarak modern çerçeveli tasarıma geçildi.' },
            { version: '2.7.0-ota.3', date: '22 Aralık 2026', commit: 'af42404', summary: 'Canlı oda davet penceresindeki geri sayım tüm oda katılımcıları arasında gerçek zamanlı senkronize edildi.' },
            { version: '2.7.0-ota.2', date: '22 Aralık 2026', commit: 'a2bcecf', summary: 'Canlı oda davet bildirimlerine Reddet butonu ve reddeden kullanıcılar için 10 dakikalık küresel davet engeli eklendi.' },
            { version: '2.7.0-ota.1', date: '19 Aralık 2026', commit: 'bd3a501', summary: 'v2.7.0 (versionCode 271) imzalı taban derleme ve ilk uyumlu canlı OTA paketi.' }
        ],
        affectedFiles: [
            'android/app/build.gradle',
            'android/app/src/main/java/com/oxypace/app/MainActivity.java',
            'android/app/src/main/java/com/oxypace/app/MediaPlaybackService.java',
            'android/app/src/main/java/com/oxypace/app/OxypaceMessagingService.java',
            'android/app/src/main/res/drawable/ic_media_replay.xml',
            'services/portalNotificationService.js',
            'client/src/utils/audioPlaybackManager.js',
            'client/src/components/PostAttachments.jsx',
            'client/src/pages/Portal.jsx',
            'client/src/utils/portalNavigation.js'
        ],
        filesModified: 39
    },
    {
        version: 'v2.6.9',
        versionCode: 270,
        releaseDate: '13 Aralık 2026',
        commitHash: '6166a46',
        status: 'stable',
        title: 'Yeni Krom Marka & Siyah Kapak İkonu, 10 Kategorili Android Bildirim Kanalları, Cihaz Geri Tuşu Çıkışı, Düşük Model Cihaz Optimizasyonu & Kusursuz Akış/Sohbet Dönüşü',
        summary: 'Oxypace Android istemcisinin en kararlı ve kapsamlı sürümü yayınlandı. Yeni metalik krom Oxypace amblemi, yazı logosu, çerçevesiz EVENT HORIZON butonu ve saf siyah arka planlı Android kapak/açılış ikonları eklendi. Android Cihaz Ayarları → Bildirimler alanına 5 grup altında 10 bildirim kategorisi ve 2 aktif servis kanalı tanımlandı (Admin Toplu Sistem Bildirimleri kapatılamaz istisna olarak korundu). Donanım geri tuşuyla çift basışta uygulamadan çıkış, düşük model cihazlarda soğuk açılış donması ve arayüz bozulması giderimi, konferans canlı oda onarımı, anlık sabit sohbet medyaları, derin kaydırmada tam gönderi/sohbet konumuna dönüş, kayıtlı hesap silme onayı ve avatar ayna çevirme özelliği tek bir 19.7 MB optimize APK altında toplandı.',
        category: 'feature',
        apkSize: '19.7 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Yeni Krom Marka Kimliği & Siyah Kapak İkonu: Metalik krom amblem + yazı logosu, tıklandığında dikdörtgen çerçevesi beliren EVENT HORIZON butonu, 24 siyah arka planlı Android launcher ikonu ve 26 açılış ekranı',
            '10 Kategorili Android Cihaz Bildirim Kanalları: Doğrudan Mesajlar, Canlı Oda Davetleri, Portal Paylaşımları, Portal İstekleri, Arkadaşlık, Yorum/Yanıt/Alıntı, Beğeni, Güvenlik, Hesap/Rozet ve Güncelleme kanalları; Admin Toplu Sistem Bildirimleri asla kapatılamaz',
            'Merkezi Geri Tuşu Çıkışı & Düşük Model Cihaz Hızı: Çift basışta sorunsuz çıkış, 577 KB LiveKit chunk’ının açılıştan ayrılması, kullanılmayan 3.5 MB fontun kaldırılması, GPU katman ve dvh/WebView düzen koruması',
            'Konferans Canlı Oda, Sabit Sohbet Medyası, Tam Konum Geri Dönüşü, Hesap Kaldırma Onayı & Avatar Ayna Modu: Konferans odası TDZ onarımı, Frame-0 sohbet medya rezervasyonu, ResizeObserver post kilidi ve statik/GIF ayna çevirme'
        ],
        changes: [
            { type: 'ui', text: 'Krom Marka & Android İkonlar: Navbar.jsx/.css, MobileWelcomeFlow.jsx/.css, Home.jsx, ic_launcher_background.xml, 24 saf siyah zeminli mipmap ikonu ve 26 açılış ekranı metalik krom amblemle yenilendi.' },
            { type: 'feat', text: '10 Kategorili Android Cihaz Bildirim Kanalları: OxypaceMessagingService.java, MainActivity.java, notificationPreferences.js, Notification.js, pushService.js, admin.js ve Settings.jsx ile 5 grup / 10 kanal + çift yönlü cihaz tercih senkronizasyonu eklendi.' },
            { type: 'perf', text: 'Merkezi Geri Tuşu Çıkışı & Düşük Model Cihaz Optimizasyonu: nativeBackHandler.js, voiceConnectionState.js, displayScale.js, App.jsx ve index.css ile çift basışta çıkış, LiveKit chunk ayrımı ve düşük donanım kararlılığı sağlandı.' },
            { type: 'fix', text: 'Konferans Canlı Oda, Sabit Sohbet Medyası, Derin Kaydırma Dönüşü, Hesap Onayı & Avatar Ayna: ConferenceChannel.jsx, chatReturnContext.js, feedReturnContext.js, Inbox.jsx, Portal.jsx, ImageCropper.jsx ve routes/media.js güncellendi.' }
        ],
        otaUpdates: [
            { version: '2.6.9-ota.8', date: '19 Aralık 2026', commit: '935c9a4', summary: 'Güvenlik soruları ve eski adım adım tanıtım kaldırıldı; yeni kullanıcılara hareketli "Portalları Keşfet!" yönlendirme etiketi, hoşgeldin/uygulama indirme e-postası, web girişiyle silinmeyen mobil sürüm & canlı IP cihaz yüklülük takibi, portal kanalları için varsayılan bildirim ayarı, üye olunmayan gizli portalların her yerden portal kartı penceresi olarak açılması ve gizli portal gönderilerinde sahip kontrollü dış erişim (alıntı/bağlantı) izni eklendi.' },
            { version: '2.6.9-ota.7', date: '18 Aralık 2026', commit: '8463dd5', summary: 'Mobilde rem ölçeklemesi ile JS sabit piksel yüksekliğinin çakışması giderildi; boş ve tek satır post barı saf 9999px kavisli 3rem kapsül ve tam ortalı +/Gönder hizalamasına kilitlendi.' },
            { version: '2.6.9-ota.6', date: '18 Aralık 2026', commit: 'ef693cd', summary: 'Mobilde boş post barının yer tutucu metin yüzünden erken büyümesi giderildi; boş ve tek satırda saf 48px kavisli görünüm korundu.' },
            { version: '2.6.9-ota.5', date: '18 Aralık 2026', commit: 'e673a1f', summary: 'Portal gönderi barı büyürken Inbox.css 9999px sızıntısı izole edilerek düz yan kenarlı 18px yumuşak köşeli dikdörtgene dönüştürüldü; + butonu sol üstte sabitlendi, Gönder butonu paragrafla aşağı iner hale getirildi ve Twitter/X genişleme dinamikleri uygulandı.' },
            { version: '2.6.9-ota.4', date: '18 Aralık 2026', commit: 'fdba1bf', summary: 'Portal gönderi oluşturma barı satır sonu otomatik genişleyen çok satırlı paragraf destekli yapıya (auto-expanding textarea) geçirildi; Enter ile alt satır/boş satır, Ctrl+Enter veya Gönder ile paylaşım eklendi.' },
            { version: '2.6.9-ota.3', date: '14 Aralık 2026', commit: '4286cb4', summary: 'Animasyonlu WebP (-anim) portal avatar desteği, gereksiz Twitter widgets.js enjeksiyonunun kaldırılması, hafif medya ön-yükleme (preloadUtils) ve Keşfet iskelet kart + LCP hızlandırmaları.' },
            { version: '2.6.9-ota.2', date: '13 Aralık 2026', commit: '79cbc01', summary: 'EVENT HORIZON logosu netleştirildi (backdrop-filter kaldırıldı + 4x Lanczos3 PNG), yalnızca tıklandığında beliren hafif yumuşak köşeli dikdörtgen çerçeve onarıldı ve header logo hizalaması ile ayırıcı çizgi dengelendi.' },
            { version: '2.6.9-ota.1', date: '13 Aralık 2026', commit: '6166a46', summary: 'v2.6.9 (versionCode 270) imzalı taban derleme ve ilk uyumlu canlı OTA paketi.' }
        ],
        affectedFiles: [
            'android/app/build.gradle',
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java',
            'android/app/src/main/java/com/globalmessage/app/OxypaceMessagingService.java',
            'client/src/components/Navbar.jsx',
            'client/src/components/MobileWelcomeFlow.jsx',
            'client/src/utils/nativeBackHandler.js',
            'client/src/utils/notificationUtils.js',
            'client/src/utils/chatReturnContext.js',
            'client/src/utils/feedReturnContext.js',
            'client/src/pages/Inbox.jsx',
            'client/src/pages/Portal.jsx',
            'client/src/components/ConferenceChannel.jsx',
            'client/src/components/ImageCropper.jsx',
            'utils/notificationPreferences.js'
        ],
        filesModified: 54
    },
    {
        version: 'v2.6.8',
        versionCode: 269,
        releaseDate: '12 Aralık 2026',
        commitHash: '062eccd',
        status: 'stable',
        title: 'YouTube Tarzı Video Oynatıcı, Hızlı Medya Önizleme & Frame-0 Çerçeveleme, Kompakt Profil Menüsü & 24 Canlı OTA İyileştirmesi',
        summary: 'Mobil dosya indirmelerinde anlık iptal, video oynatıcıda alt sınır süre çizgisi, çift dokunuşla ileri/geri sarma, otomatik yatay tam ekran ve 120fps sürükleme tepkisi devreye alındı. Ses ve video oynatıcıların çakışması giderildi; R2 immutable önbellek ve WebP önizlemeleriyle medya yükleme hızı katlandı. Profil menüsü kompaktlaştırılıp tema anahtarı çıkış butonunun yanına taşındı; portal duyuru kanalı yetkileri, rozet bilgi etiketleri ve v2.6.9 öncesi tüm 24 canlı OTA güncellemesi bu taban üzerinde doğrulandı.',
        category: 'feature',
        apkSize: '20.1 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Yenilenen Mobil & Masaüstü Video Oynatıcı: Alt çizgi zaman barı, çift dokunuşla sarma, akıcı otomatik yatay tam ekran, 120fps sürükleme ve ses/video çakışma engeli',
            'Hızlı Medya Yükleme & Akıllı Çerçeveleme: WebP önizleme üretimi, Frame-0 boyut rezervasyonu, R2 immutable CDN önbellekleme ve dikey/yatay orantılı medya çerçevesi',
            'Anlık İndirme İptali & Kompakt Header Menüsü: Native DownloaderPlugin anlık iptal, çıkış onay penceresi, simetrik aydınlık/karanlık tema anahtarı ve üst üste kayıtlı hesap avatarları',
            '24 Aşamalı Canlı OTA Döngüsü: ota.2–ota.24 boyunca canlı oda, sohbet medyası, derin kaydırma, düşük model cihaz performansı, geri tuşu çıkışı ve krom marka geçişleri'
        ],
        changes: [
            { type: 'ui', text: 'Video & Ses Oynatıcı: VideoPlayer.jsx/.css ve audioPlaybackManager.js üzerinde YouTube tarzı mobil kontroller, masaüstü hover uyumu, 120fps sürükleme ve karşılıklı ses/video kilidi eklendi.' },
            { type: 'perf', text: 'Medya Hızı & İndirme İptali: DownloaderPlugin.java, downloadHelper.js, routes/media.js, PostAttachments.jsx ve PostCard.jsx ile WebP önizleme, Frame-0 ölçülendirme ve anlık indirme iptali sağlandı.' },
            { type: 'ui', text: 'Header Menüsü & Portal Akışı: Navbar.jsx/.css ve Portal.jsx/.css üzerinde dış çerçeve sadeleştirme, kompakt profil menüsü, simetrik tema anahtarı ve kayıtlı hesap avatarları uygulandı.' },
            { type: 'fix', text: 'v2.6.9 Hazırlık OTA Serisi (ota.13–ota.24): Konferans canlı oda TDZ onarımı, sohbet medya hızı/geri dönüşü, derin akış dönüşü, düşük model cihaz optimizasyonu, hesap silme onayı, avatar ayna çevirme ve krom logolar canlı yayınlandı.' }
        ],
        otaUpdates: [
            { version: '2.6.8-ota.24', date: '13 Aralık 2026', commit: 'eb3c3b7', summary: 'merge-mobile.js üzerinde blog/out eski logo ezmesinin engellenmesi ve krom yazı logosu senkronu.' },
            { version: '2.6.8-ota.23', date: '13 Aralık 2026', commit: '2b32569', summary: 'Yeni metalik krom Oxypace logoları, çerçevesiz EVENT HORIZON butonu ve Home karşılama güncellemesi.' },
            { version: '2.6.8-ota.22', date: '13 Aralık 2026', commit: 'f9923f0', summary: '10 kategorili Android bildirim tercih altyapısı ve kapatılamaz Admin Toplu Bildirim istisnası.' },
            { version: '2.6.8-ota.21', date: '13 Aralık 2026', commit: '19b8027', summary: 'Portal.jsx geri tuşu dinleyicisinde TDZ hatası acil düzeltmesi.' },
            { version: '2.6.8-ota.20', date: '13 Aralık 2026', commit: '8bfbd4d', summary: 'Merkezi donanım geri tuşu yöneticisi ve çift basışta uygulamadan çıkış desteği.' },
            { version: '2.6.8-ota.19', date: '13 Aralık 2026', commit: 'd7da7a2', summary: 'Avatar kırpıcıya statik ve hareketli GIF destekli yatay ayna çevirme butonu eklendi.' },
            { version: '2.6.8-ota.18', date: '13 Aralık 2026', commit: '6af0dbe', summary: 'Kayıtlı hesap kaldırma işleminden önce onay penceresi zorunluluğu getirildi.' },
            { version: '2.6.8-ota.17', date: '13 Aralık 2026', commit: 'dc47035', summary: 'Düşük model cihazlarda soğuk açılış donması ve WebView düzen bozulması optimizasyonu.' },
            { version: '2.6.8-ota.16', date: '13 Aralık 2026', commit: '7326338', summary: 'Post akışı derin kaydırmada ResizeObserver ankraj kilidi ile tam gönderiye kusursuz dönüş.' },
            { version: '2.6.8-ota.15', date: '13 Aralık 2026', commit: '6b6788f', summary: 'Uygulama içi/dışı bağlantılardan çıkış sonrası yarım kalan sohbete tam konumla geri dönüş.' },
            { version: '2.6.8-ota.14', date: '13 Aralık 2026', commit: '2fe1453', summary: 'Sohbet medyalarında WebP önizleme, Frame-0 yer rezervasyonu ve en alta yapışık kaydırma.' },
            { version: '2.6.8-ota.13', date: '13 Aralık 2026', commit: '42300e7', summary: 'Konferans Canlı Oda açılışındaki TDZ çökmesinin ve yetki argümanlarının onarımı.' },
            { version: '2.6.8-ota.10–12', date: '12 Aralık 2026', commit: '050d7c3', summary: 'Kompakt profil menüsü, simetrik tema switch, üst üste kayıtlı hesap avatarları ve ortalı Çıkış butonu.' },
            { version: '2.6.8-ota.5–9', date: '12 Aralık 2026', commit: '9de2474', summary: 'YouTube tarzı video kontrolleri, 120fps süre sürükleme, tam ekran yazar/3-nokta menü ve ses-video kilidi.' },
            { version: '2.6.8-ota.2–4', date: '12 Aralık 2026', commit: 'f7fb841', summary: 'Orantılı mobil medya çerçevesi, WebP/R2 önbellek hızı, dış akış çerçevesi sadeleştirme ve Inbox + menüsü.' }
        ],
        affectedFiles: [
            'android/app/src/main/java/com/globalmessage/app/DownloaderPlugin.java',
            'client/src/components/VideoPlayer.jsx',
            'client/src/components/VideoPlayer.css',
            'client/src/utils/audioPlaybackManager.js',
            'client/src/components/Navbar.jsx',
            'client/src/components/Navbar.css',
            'client/src/pages/Portal.jsx',
            'client/src/components/PostAttachments.jsx',
            'routes/media.js'
        ],
        filesModified: 36
    },
    {
        version: 'v2.6.7',
        versionCode: 268,
        releaseDate: '9 Aralık 2026',
        commitHash: 'dff4925',
        status: 'stable',
        title: 'Kilit Ekranı Gizliliği, Sürükleyici Tam Ekran, Yazı Boyutu Ölçekleme, Profil Yenilemesi & Canlı RAM Önbellek Mimarisi',
        summary: 'Android kilit ekranında bildirim gizliliği (VISIBILITY_PRIVATE), sürükleyici tam ekran (immersive mode), portal üyelik isteği bildirimleri ve yönetici uyarı sistemi eklendi. Platform genelinde orantılı rem yazı boyutu ölçekleme, 60fps Yönetici Paneli Masaüstü Modu, gümüş taçlı kurucu portal kartları, kaldırılabilir profil avatar/banner, varsayılan avatarlar, konum seçici, kompakt bağlantı önizlemeleri ve sıfır-şelale canlı RAM önbellek mimarisi yayınlandı.',
        category: 'feature',
        apkSize: '20.4 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Kilit Ekranı Gizliliği & Immersive Tam Ekran: Bildirim içeriklerinin kilit ekranında gizlenmesi ve kenarsız tam ekran sistem çubuğu yönetimi',
            'Profil & Rozet Yenilemesi: Gümüş kurucu portal kartları, 2 sütunlu mobil arkadaşlar, 3 noktalı banner menüsü, istatistikler, konum seçici ve Twitter/X hizalı doğrulama rozetleri',
            'Yazı Boyutu & Admin Masaüstü Modu: %85–%110 arası orantılı metin ölçekleme ve 60fps yakınlaştırılabilir yönetici paneli',
            'Canlı RAM Önbellek & Bot Yönetimi: Eski veri parlamasının kaldırılması, kanonik CDN avatar önizlemeleri ve kullanıcı kartı tarzında Bot Yönetimi modülü'
        ],
        changes: [
            { type: 'infra', text: 'Native Gizlilik & Tam Ekran: MainActivity.java, OxypaceMessagingService.java ve SystemBarManager üzerinde VISIBILITY_PRIVATE ve immersive fullscreen eklendi.' },
            { type: 'ui', text: 'Profil, Rozet & Yazı Ölçeği: Profile.jsx/.css, displayScale.js, Settings.jsx, Badge.jsx ve AdminDashboard.jsx yenilendi.' },
            { type: 'perf', text: 'Canlı RAM Önbellek & Bot Modülü: memoryCache.js, AuthContext.jsx, routes/admin.js ve routes/users.js ile sıfır-şelale önbellek ve Bot Yönetimi kart görünümü eklendi.' }
        ],
        otaUpdates: [
            { version: '2.6.7-ota.26', date: '11 Aralık 2026', commit: '98fced1', summary: 'Canlı senkronize RAM önbellek, sıfır-şelale açılış ön-yüklemesi ve kanonik CDN avatar önizlemeleri.' },
            { version: '2.6.7-ota.25', date: '11 Aralık 2026', commit: '02c2d19', summary: 'Gümüş taçlı kurucu kartları, kaldırılabilir avatar/banner, varsayılan avatarlar, konum seçici ve kompakt bağlantı önizlemesi.' },
            { version: '2.6.7-ota.24', date: '10 Aralık 2026', commit: 'a065b56', summary: '2 sütunlu mobil arkadaşlar, 3 noktalı banner menüsü, görünür geri butonu, istatistikler ve web sitesi alanı.' }
        ],
        affectedFiles: [
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java',
            'android/app/src/main/java/com/globalmessage/app/OxypaceMessagingService.java',
            'client/src/pages/Profile.jsx',
            'client/src/utils/memoryCache.js',
            'client/src/utils/displayScale.js',
            'client/src/pages/AdminDashboard.jsx',
            'routes/admin.js'
        ],
        filesModified: 41
    },
    {
        version: 'v2.6.6',
        versionCode: 267,
        releaseDate: '3 Aralık 2026',
        commitHash: 'a857d4f',
        status: 'stable',
        title: 'Dikey Ekran Kilidi, Gelişmiş Fotoğraf Düzenleyici, Taslak Önizleme & Canlı Üye Çevrimiçi Durumu',
        summary: 'Mobil uygulamada istemsiz ekran dönmelerini önleyen sıkı dikey ekran kilidi (tam ekran video hariç), dokunmatik metin/filtre/kırpma destekli dahili fotoğraf düzenleyici, kamera ve taslak önizleme düzenleme akışı ile portal üyeleri için gerçek zamanlı çevrimiçi durum senkronizasyonu devreye alındı.',
        category: 'feature',
        apkSize: '20.5 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Sıkı Dikey Kilit & Akıllı Video Döndürme: Uygulama genelinde sabit dikey kullanım, yalnızca tam ekran videoda yatay dönüş izni',
            'Dahili Fotoğraf Düzenleyici: Paylaşım öncesi dokunmatik metin ekleme, renk seçici, filtre ve kırpma araçları',
            'Taslak Önizleme & Canlı Çevrimiçi Üye Sayacı: Medya göndermeden önce taslak düzenleme ve Redis tabanlı anlık çevrimiçi üye görünümü'
        ],
        changes: [
            { type: 'feat', text: 'Ekran Yönü & Fotoğraf Düzenleyici: AndroidManifest.xml, ScreenOrientationManager ve kamera/fotoğraf düzenleyici bileşenleri eklendi.' },
            { type: 'feat', text: 'Canlı Üye Durumu: routes/portals.js ve PortalSidebar.jsx üzerinde gerçek zamanlı çevrimiçi üye takibi uygulandı.' }
        ],
        affectedFiles: [
            'android/app/src/main/AndroidManifest.xml',
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java',
            'client/src/components/CameraCaptureModal.jsx',
            'client/src/components/PortalSidebar.jsx',
            'routes/portals.js'
        ],
        filesModified: 19
    },
    {
        version: 'v2.6.5',
        versionCode: 266,
        releaseDate: '28 Kasım 2026',
        commitHash: '8c0bb29',
        status: 'stable',
        title: 'Tam Yığın Akıcılık Yenilemesi, Cloudflare Edge CDN Medya Akışı & Tek-RTT Video Başlatma',
        summary: 'WebView yüzey performansı, GPU bulanıklık optimizasyonu, sıfır yeniden çizimli video oynatıcı, paralel portal yükleme ve veritabanı sorgu hızlandırmalarıyla 4 aşamalı mimari yenileme tamamlandı. Tüm R2 medya ve videoları doğrudan Cloudflare Edge (cdn.oxypace.com.tr) üzerinden tek-RTT Range akışı ve faststart remux ile sunulmaya başlandı; Capgo v8 için temiz POSIX OTA zip paketleyici eklendi.',
        category: 'perf',
        apkSize: '21.0 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Cloudflare Edge CDN & Tek-RTT Video: R2 medya/videolarının doğrudan cdn.oxypace.com.tr üzerinden faststart + viewport ön-tamponlama ile anında başlaması',
            '4 Aşamalı Performans Yenilemesi: WebView akıcılığı, hafif GPU katmanları, paralel portal sorguları ve kanal kenar çubuğu sadeleştirmesi',
            'Temiz POSIX OTA Paketleme: Capgo v8 açma uyumluluğu için scripts/create-bundle.js iyileştirmesi'
        ],
        changes: [
            { type: 'perf', text: 'CDN & Video Akışı: utils/mediaConfig.js, routes/media.js, VideoPlayer.jsx ve videoTranscoder.js üzerinden doğrudan Cloudflare Edge tek-RTT video akışı sağlandı.' },
            { type: 'build', text: 'Mimari & OTA Paketleme: scripts/create-bundle.js, Portal.jsx, index.css ve sunucu sorgu indeksleri optimize edildi.' }
        ],
        affectedFiles: [
            'utils/mediaConfig.js',
            'routes/media.js',
            'utils/videoTranscoder.js',
            'scripts/create-bundle.js',
            'client/src/components/VideoPlayer.jsx',
            'client/src/pages/Portal.jsx'
        ],
        filesModified: 28
    },
    {
        version: 'v2.6.3',
        versionCode: 263,
        releaseDate: '23 Kasım 2026',
        commitHash: 'HEAD',
        status: 'stable',
        title: 'SHA-256 Doğrulamalı Arka Plan OTA, Görünür Sürüm Takibi, Anlık UI Senkronizasyonu, Orijinal Video Kalitesi, Sıralı Ses/MediaSession & HEIC Desteği',
        summary: 'Capgo CapacitorUpdater v8.54.2 için SHA-256 checksum desteği sunucuya ve istemciye entegre edilerek arka planda sessiz OTA indirmelerinin sorunsuz uygulanması sağlandı. Güncelleme tamamlandığında kullanıcıya görünür toast bildirimi ve Ayarlar ekranında sürüm + manuel kontrol eklendi. Portal üyelikleri/postları/profilleri için gerçek zamanlı senkronizasyon, videolarda gerçek orijinal kalite seçimi, çoklu seslerde sıralı oynatma + kilit ekranı kontrolü ve .heic/.heif görsel desteği dahil edildi.',
        category: 'feature',
        apkSize: '43 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'SHA-256 Checksum Doğrulamalı OTA & Görünür Bildirim: bundle.zip SHA-256 doğrulaması, Ayarlar sürüm/OTA satırı, Güncelleme Denetle butonu ve güncelleme sonrası açılışta bilgi bildirimi',
            'Anlık UI Senkronizasyonu: Portal katılma/ayrılma, yeni gönderiler, profil ve portal düzenlemelerinin sayfayı kapatıp açmadan anında güncellenmesi',
            'Gerçek Orijinal Video Kalitesi: Mobilde otomatik 720p seçildiğinde bile gerçek orijinal çözünürlüğün ve tüm alt kademelerin eksiksiz listelenmesi',
            'Tekil/Sıralı Ses Oynatma & MediaSession + HEIC Desteği: Çoklu ses postlarında sıradaki sese otomatik geçiş, kilit ekranı/bildirim kontrolleri ve .heic/.heif yükleme/görüntüleme'
        ],
        changes: [
            { type: 'OTA Checksum & UI', detail: 'server.js (/api/app/version otaChecksum, /api/app/ota-check checksum), otaUpdater.js ve Settings.jsx güncellendi.' },
            { type: 'Gerçek Zamanlı Akış', detail: 'routes/portals.js, routes/users.js, utils/videoTranscoder.js, AuthContext.jsx, useRealtimeSync.js, PortalSidebar.jsx, Portal.jsx ve Profile.jsx güncellendi.' },
            { type: 'Video & Ses Oynatıcı', detail: 'VideoPlayer.jsx, audioPlaybackManager.js, PostAttachments.jsx ve AudioRecorderPopover.jsx yenilendi.' },
            { type: 'HEIC/HEIF Desteği', detail: 'utils/heicConverter.js, middleware/upload.js, routes/media.js, heicHelper.js ve tüm medya seçiciler güncellendi.' }
        ],
        filesModified: 27
    },
    {
        version: 'v2.6.2',
        versionCode: 262,
        releaseDate: '23 Kasım 2026',
        commitHash: 'HEAD',
        status: 'stable',
        title: 'Uzantıya Özel Bildirim Kartları, Sessiz & Avatarlı Mesaj Yanıtlama, Otomatik OTA Güncelleyici & Sürüm Takip Paneli',
        summary: '.docx, .mp3, .pptx, .xlsx, .zip, kod dosyaları ve klasör paylaşımlarının PDF olarak algılanması tamamen giderilerek her dosya uzantısına özel ikon ve renkte bildirim kartları geliştirildi. Portal yeni gönderi bildirimleri tekil hale getirilirken DM bildirimlerinde 6 mesaja kadar akıllı birikme sağlandı; bildirimden yanıt verildiğinde ses çalınmadan önceki mesajlar korunup kullanıcının kendi avatarı eklendi. Ön plana dönüşte otomatik OTA güncelleme ve Yönetici Paneli Mobil Sürüm & OTA Takip ekranı devreye alındı.',
        category: 'feature',
        apkSize: '41 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Uzantıya Özel Bildirim Tasarımı: .docx (Word), .pptx (PowerPoint), .xlsx (Excel), .zip/.rar (Arşiv), kod, klasör, .mp3 (Müzik) ve .pdf dosyaları için özgün kart/ikon tasarımları',
            'Sessiz & Geçmiş Korumalı Satır İçi Yanıtlama: Bildirimden yanıt gönderildiğinde tekrar bildirim sesi çalmaması, önceki mesajların görünür kalması ve kendi dairesel avatarımızın gösterilmesi',
            'Otomatik OTA Güncelleyici: Uygulama açılışı ve ön plana dönüşte arka planda sessiz canlı güncelleme (canlı çağrıyı kesmeden uygulama) + tek komutluk npm run ota:release akışı',
            'Yönetici Sürüm & OTA Takip Paneli: Hangi kullanıcının hangi APK ve canlı OTA sürümünü kullandığını canlı istatistik ve filtrelerle izleme'
        ],
        changes: [
            { type: 'Dosya Türü & Uzantı Algılama', detail: 'portalNotificationService.js içinde attachment kind önceliği düzeltilip fileName, fileExt, fileSize ve folderFileCount alanları eklendi.' },
            { type: 'Android Bildirim & Yanıtlama', detail: 'OxypaceMessagingService.java, DirectReplyReceiver.java ve MainActivity.java üzerinde createMinimalFileCardBitmap, MAX_DM_ACCUMULATED=6 ve sessiz appendReplyAndUpdateNotification uygulandı.' },
            { type: 'Otomatik OTA Yaşam Döngüsü', detail: 'otaUpdater.js, config/appVersion.js ve scripts/release-ota.js ile sessiz ön plan OTA kontrolü ve canlı çağrı koruması eklendi.' },
            { type: 'Admin Sürüm & OTA Takibi', detail: 'User.js (otaVersion), routes/admin.js (/api/admin/app-versions), MobileAppAdoptionPanel.jsx ve AdminDashboard.jsx güncellendi.' }
        ],
        filesModified: 16
    },
    {
        version: 'v2.6.1',
        versionCode: 261,
        releaseDate: '22 Kasım 2026',
        commitHash: 'HEAD',
        status: 'stable',
        title: 'Cihaz Bildirimi Tasarımı, Özel Müzik/Ses Bildirim Kartı, Silinen Bildirimlerin Birikmemesi & Canlı OTA Güncelleyici',
        summary: 'Portal cihaz bildirimlerinde yazarın görünen adı ile @kullanıcı adı yan yana hizalandı ve bildirim alt kenarına temiz boşluk eklendi. Bildirim çekmecesinden silinen mesaj veya portal post bildirimlerinin okundu sayılmadan bir sonraki bildirimde tekrar birikmesi engellendi. Müzik ve ses dosyaları için özel dalga/kapak tasarımlı bildirim kartı ile mobilde ince ses oynatıcı görünümü eklendi; kendi sunucumuz üzerinden canlı arayüz güncellemesi sağlayan @capgo/capacitor-updater entegre edildi.',
        category: 'feature',
        apkSize: '40 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Portal Bildirim Kartı & İsim Hizalaması: Yazar adı ile @kullanıcı adının yan yana gösterilmesi ve bildirim kartlarının alt kenarından ayrılması için temiz alt boşluk eklenmesi',
            'Silinen Bildirim Birikmesinin Önlenmesi: NotificationDismissReceiver ve sistem tepsisi kontrolüyle cihazdan silinen bildirimlerin okundu işaretlenmeden bir sonraki bildirimde tekrar görünmemesi',
            'Özel Müzik & Ses Bildirim Kartı: Ses dosyalarının PDF gibi görünmesi giderilerek kapak, oynatma ikonu, ses dalgası ve süre/boyut içeren özgün ses kartı tasarımı',
            'Canlı OTA Güncelleyici & Mobil İnce Ses Kartı: @capgo/capacitor-updater (self-hosted bundle.zip) entegrasyonu ve mobilde çerçevesiz oynatma butonlu ince ses kartı'
        ],
        changes: [
            { type: 'Bildirim Tasarımı & Müzik Kartı', detail: 'OxypaceMessagingService.java ve portalNotificationService.js üzerinde formatAuthorLabel, createMinimalAudioCardBitmap ve şeffaf alt boşluklu görsel/kart çıktıları güncellendi.' },
            { type: 'Bildirim Silme Takibi', detail: 'NotificationDismissReceiver.java, AndroidManifest.xml ve aktif tepsi kontrolüyle silinen bildirimlerin yerel birikme geçmişinden temizlenmesi sağlandı.' },
            { type: 'Canlı OTA Güncelleme', detail: '@capgo/capacitor-updater, otaUpdater.js, App.jsx, server.js (/api/app/version) ve proguard-rules.pro ile otomatik canlı paket güncelleme altyapısı kuruldu.' },
            { type: 'Mobil Ses Oynatıcı & DM Gizliliği', detail: 'PostAttachments.jsx/.css üzerinde mobil ince ses oynatıcı ve DM gizliliği/bildirim iyileştirmeleri pakete dahil edildi.' }
        ],
        filesModified: 14
    },
    {
        version: 'v2.6.0',
        versionCode: 260,
        releaseDate: '22 Kasım 2026',
        commitHash: 'HEAD',
        status: 'stable',
        title: 'Portal Cihaz Bildirimleri, Orijinal Uzantılı İndirme, Ekran Paylaşımı Sesi, Canlı Oda Arayüzü & 3D Dünya Yenilemesi',
        summary: 'Tek aktif hesapta portal bildirim ayarlarının kesintisiz cihaz bildirimi iletmesi sağlandı. Post eklerinin (.pptx, .docx, .zip vb.) mobilde .mp4 olarak kaydedilmesi sorunu giderilerek orijinal uzantı ve MIME türü korundu. Canlı odalarda Android AudioPlaybackCapture + WebRTC ekran paylaşımı sesi aktarımı, Birlikte İzle yapıştır butonu, masaüstü dikey/mobil yatay sağ üst kontroller, otomatik gizlenme, YouTube nocookie/iframe kurtarma motoru ve Google Earth seviyesinde 3D Dünya haritası yayınlandı.',
        category: 'feature',
        apkSize: '40 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Portal Bildirimleri (Tek Aktif Hesap): Aktif hesap doğrulama, legacy kullanıcı filtresi ve 4 KB FCM yük sınırı düzeltmeleriyle seçili portal bildirimlerinin cihaza anında ulaşması',
            'Orijinal Uzantıyla Dosya İndirme: DownloaderPlugin.java ve downloadHelper.js üzerinde .pptx, .docx, .xlsx, .zip vb. post eklerinin .mp4’e çevrilmeden kendi uzantısıyla indirilmesi',
            'Canlı Oda Ekran Paylaşımı Sesi: Android AudioPlaybackCapture (24kHz PCM16 → WebAudio MediaStream) ve Web/Desktop ekran sesi yakalama + WebRTC renegotiation iyileştirmesi',
            'Birlikte İzle & Canlı Oda Arayüzü + 3D Dünya: Çalışan @capacitor/clipboard + yerel Android pano yapıştır butonu, YouTube çok kademeli kurtarma ve Google Earth düzeyinde 3D Dünya küresi'
        ],
        changes: [
            { type: 'Portal Cihaz Bildirimleri', detail: 'portalNotificationService.js, DirectReplyReceiver.java, OxypaceMessagingService.java ve MainActivity.java üzerinde aktif kullanıcı izleme ve kompakt FCM yükü sağlandı.' },
            { type: 'Orijinal Dosya Uzantıları', detail: 'DownloaderPlugin.java ve downloadHelper.js içinde resolveMimeType / guessMimeTypeFromFilename eklendi, MP4 optimize adımı yalnızca video konteynerleriyle sınırlandı.' },
            { type: 'Ekran Paylaşımı Sesi', detail: 'MainActivity.java (AudioPlaybackCapture), VoiceContext.jsx (WebAudio bridge + renegotiate) ve desktop/main.js (loopback audio) güncellendi.' },
            { type: 'Pano Yapıştır, Canlı Oda & 3D Dünya', detail: '@capacitor/clipboard kök projeye eklenerek CallManager.readClipboard yedeği bağlandı; WatchPartyPlayer, VoiceChannel ve EarthCanvas iyileştirildi.' }
        ],
        filesModified: 14
    },
    {
        version: 'v2.5.9',
        versionCode: 259,
        releaseDate: '12 Kasım 2026',
        commitHash: 'HEAD',
        status: 'stable',
        title: 'Alt Sayfa Paylaşım Deneyimi, Kapak/Paletli Ses Kartları, Orantılı Video Zaman Önizleme & Tam Ekran / Dokunmatik Kararlılığı',
        summary: 'Gönderi paylaşım penceresi Portal katmanına taşınıp masaüstünde ortalanırken mobilde ekranın altından açılan pratik bir sayfaya dönüştürüldü; portal davet penceresi tüm platformlarda ortalanıp siyah/gümüş/beyaz mimari tema ile yenilendi. Ses dosyalarında kapak görseli, kapağa uyumlu hareketli renk paleti, Ses Kaydı / Ses Dosyası ayrımı ve 00:00 hiza hatası düzeltildi. Normal gönderi ve Birlikte İzle videolarına oynatıcı boyutuna orantılı büyüyüp küçülen dokun-sürükle zaman çizelgesi önizlemesi eklendi; canlı odalarda tam ekrandan çıkışta portal menüsüne yönlendirme ve dokunmatik kilitlenme sorunları giderildi.',
        category: 'feature',
        apkSize: '40 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Paylaş & Davet Penceresi Portal Düzeni: Paylaşım alanı masaüstünde ekran ortasında, mobilde alttan açılır yapıda; kullanıcı davet penceresi web ve mobilde tam ortalı',
            'Gelişmiş Ses Kartları: Minimal kapak görseli, kapak rengine uyarlanan hareketli arka plan paleti, Ses Kaydı / Ses Dosyası ayrımı ve 00:00 tam sıfır hizalı süre çubuğu',
            'Orantılı Video Zaman Çizelgesi Önizleme: Normal video gönderileri ve Birlikte İzle VOD akışlarında oynatıcı boyutuyla orantılı küçülüp tam ekranda büyüyen dokunup sürüklenebilir anlık kare önizleme',
            'Canlı Oda Tam Ekran & Dokunmatik Onarımı: Tam ekrandan çıkınca portal menüsüne atma hatası, görünmez katmanlar/idle kilidi ve yatay/dikey geçiş sonrası dokunmatik tepkisizlik sorunları giderildi'
        ],
        changes: [
            { type: 'Paylaş & Davet Penceresi', detail: 'ShareModal.jsx ve InviteUserModal.jsx document.body üzerine taşındı; mobilde alt sayfa paylaşım ve tüm ekranlarda ortalı davet penceresi eklendi.' },
            { type: 'Ses Meta Verisi & Oynatıcı Kartı', detail: 'audioMetadata.js, mediaAttachments.js, PostAttachments.jsx ve Post.js üzerinde kapak çıkarma, hareketli renk paleti, ses kaydı ayrımı ve özel sıfır hizalı çubuk geliştirildi.' },
            { type: 'Orantılı Video Zaman Önizleme', detail: 'TimelineScrubPreview.jsx ile VideoPlayer ve WatchPartyPlayer için oynatıcı ölçeğine göre büyüyen sürüklemeli kare/süre önizlemesi eklendi.' },
            { type: 'Canlı Oda Tam Ekran & Dokunmatik', detail: 'UIContext, Portal, VoiceChannel, ConferenceChannel, WatchPartyPlayer ve MainActivity.java üzerinde yön değişimi, tam ekran çıkışı ve overlay dokunmatik öncelikleri onarıldı.' }
        ],
        filesModified: 18
    },
    {
        version: 'v2.5.8',
        versionCode: 258,
        releaseDate: '11 Kasım 2026',
        commitHash: 'HEAD',
        status: 'stable',
        title: 'Genişletilmiş Dosya/Ses/Klasör & Karma İçerik Paylaşımı, Dahili Kamera & Ses Kaydedici, Otomatik YouTube Algılama & Yenilenen Paylaşım Penceresi',
        summary: 'Oxypace paylaşım altyapısı baştan sona yenilendi. Artık aynı gönderi içinde görsel, video, ses kaydı, belge (.pptx, .doc, .xlsx, .html vb.), sıkıştırılmış klasör (.zip) ve YouTube bağlantıları bir arada paylaşılabiliyor. Açılır menü Galeri, Kamera, Ses ve Dosya seçenekleriyle sadeleştirildi; YouTube bağlantıları metin veya bağlantı alanından otomatik algılanır hale getirildi. Siyah/gümüş/beyaz mimari tema ile anlık fotoğraf/video çekimi sunan Kamera Stüdyosu, ses kaydedici açılır penceresi ve paylaşım bağlantılarını mobil localhost yerine doğrudan kanonik adrese yönlendiren yeni Paylaş penceresi yayınlandı.',
        category: 'feature',
        apkSize: '40 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Genişletilmiş Dosya, Ses & Klasör Paylaşımı: .pptx, .doc/.docx, .xlsx, .html, arşiv, ses dosyaları ve klasörlerin (.zip paketleme) 2 GB yükleme sınırıyla tek gönderide veya karma içerik olarak paylaşılabilmesi',
            'Dahili Kamera Stüdyosu & Ses Kaydedici: Neon öğelerden arındırılmış siyah/gümüş/beyaz tasarımlı anlık fotoğraf/video çekim penceresi ve ses kaydı açılır aracı',
            'Otomatik YouTube Algılama: Manuel YouTube seçeneği kaldırılarak yapıştırılan YouTube URL’lerinin tüm gönderi oluşturma alanlarında otomatik tanınması',
            'Yenilenen Paylaş Penceresi & Kanonik URL Düzeltmesi: Mobildeki localhost paylaşım bağlantısı hatası giderilerek tüm platformlarda https://oxypace.com.tr bağlantıları ve yeni Telegram/kopyalama seçenekli monokrom paylaşım penceresi eklendi'
        ],
        changes: [
            { type: 'Çoklu & Karma Dosya Altyapısı', detail: 'middleware/upload.js, models/Post.js, routes/media.js, routes/posts.js ve client/src/utils/mediaAttachments.js ile belge, ses, klasör (.zip) ve karma ek desteği eklendi.' },
            { type: 'Kamera, Ses & Dosya Modülleri', detail: 'CameraCaptureModal, AudioRecorderPopover, FileFolderPickerModal ve ComposerAttachmentTray bileşenleri Portal, Profile ve CreatePost sayfalarına entegre edildi.' },
            { type: 'Paylaş Penceresi & Kanonik URL', detail: 'shareUtils.js, ShareModal.jsx, InviteUserModal.jsx ve routes/og.js üzerinde localhost bağlantı hatası giderilerek siyah/gümüş/beyaz tasarım uygulandı.' },
            { type: 'Zorunlu Güncelleme & Sürüm 2.5.8', detail: 'Tüm istemciler için sürüm 258 (v2.5.8) yapılandırması ve zorunlu güncelleme devreye alındı.' }
        ],
        filesModified: 27
    },
    {
        version: 'v2.5.7',
        versionCode: 257,
        releaseDate: '8 Kasım 2026',
        commitHash: 'HEAD',
        status: 'stable',
        title: 'Hedef Portal & Kanal Seçimli Paylaşım Akışı, Birikimli Cihaz Bildirimleri, Profil Özel Gönderiler Filtresi & Akış İyileştirmeleri',
        summary: 'Diğer uygulamalardan Oxypace ile içerik paylaşırken doğrudan "Paylaşılacak Portalı Seç" ve hedef kanal seçme penceresi açılarak içeriklerin seçilen kanalın mesaj kutusuna otomatik eklenmesi sağlandı. Cihaz bildirimlerinde her portal/kanal için ayrı okunmamış post birikimi, kullanıcı adı ve post açıklaması gösterimi, minimal PDF kartı ve tekil aktif oturum izolasyonu devreye alındı. Profil sayfalarında tüm gönderilerin kesintisiz kaydırılması, "Özel Gönderiler" filtresi, arkadaş profillerinde gönderiye gitme butonu ve portal akışında optimize edilmiş iç boşluk düzeni eklendi.',
        category: 'feature',
        apkSize: '39.2 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Paylaşılacak Portal & Kanal Seçimi: Harici uygulamalardan paylaşılan içeriklerin tıpkı Alıntıla akışındaki gibi hedef portal ve kanal seçilerek doğrudan kanal paylaşım alanına aktarılması',
            'Birikimli Kanal Bildirimleri & Minimal PDF Kartı: Okunmamış portal/kanal gönderilerinin bildirim silinse dahi birikerek sıralanması, küçük medya önizlemesi ve minimal PDF kartı',
            'Profil Sayfası Özel Gönderiler Filtresi & Tam Akış: Gönderiler sekmesinde açılır "Özel Gönderiler" filtresi, arkadaş profillerinde gönderiye git butonu ve sınırsız gönderi kaydırma',
            'Canlı Odalarda Ekran Paylaşımı Ses Kontrolü: Ekran paylaşımı kutularında otomatik kapanan ses kısma butonu ve çevrimiçi kullanıcı sayacı düzeltmesi'
        ],
        changes: [
            { type: 'Harici Paylaşım Portal Seçici', detail: 'MainActivity.java ve App.jsx üzerinde harici paylaşımların /create yerine doğrudan QuotePortalModal ile hedef portal ve kanalın gönderi kutusuna aktarılması sağlandı.' },
            { type: 'Birikimli Cihaz Bildirimleri & Aktif Hesap İzolasyonu', detail: 'OxypaceMessagingService ve portalNotificationService üzerinde kanal bazlı okunmamış post birikimi, minimal PDF kartı ve tek aktif oturum bildirim kilidi uygulandı.' },
            { type: 'Profil & Post Kartı Düzenlemeleri', detail: 'Profile.jsx ve PostCard.css üzerinde Özel Gönderiler filtresi, tüm gönderileri yükleme/kaydırma, arkadaş profillerinde gönderiye git butonu ve post iç boşluk optimizasyonu yapıldı.' },
            { type: 'Zorunlu Güncelleme & Sürüm 2.5.7', detail: 'Tüm kurulu istemciler için minimum sürüm 257 olarak belirlendi ve zorunlu güncelleme devreye alındı.' }
        ],
        filesModified: 16
    },
    {
        version: 'v2.5.6',
        versionCode: 256,
        releaseDate: '7 Kasım 2026',
        commitHash: 'f4cd64b7',
        status: 'stable',
        title: 'Android Sistem Paylaşım Menüsü (Share Intent), Çoklu Hesap Bildirim İzolasyonu, Portal Logosu & Zengin Medya Kapaklı Cihaz Bildirimleri',
        summary: 'Oxypace artık Android sistem paylaşım menüsüne tam entegre! Galeri, Dosyalar, tarayıcı veya diğer sosyal medya uygulamalarından paylaşılan tüm metin, bağlantı, resim, video ve belgeler doğrudan Oxypace gönderi oluşturma ekranına aktarılabilir. Çoklu hesap desteğinde cihaz bildirimleri izole edildi; cihazda yalnızca o an oturumu açık olan hesabın bildirimleri gösterilir, arka plandaki hesapların bildirimleri gizlenir. Portal bildirimlerinde ise paylaşımın geldiği portalın özel avatarı sol menüde, post içerikleri (görsel, gif, video veya belge) zengin büyük kapak resmi olarak anlık bildirimde görüntülenir.',
        category: 'feature',
        apkSize: '39.2 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Android Sistem Paylaşım Menüsü (ACTION_SEND & SEND_MULTIPLE): Galeri, Dosyalar ve diğer uygulamalardan doğrudan Oxypace üzerinden tek tıkla paylaşım yapabilme',
            'Çoklu Hesap Bildirim İzolasyonu: Yalnızca uygulamada aktif oturumu açık olan hesaba ait cihaz bildirimlerinin iletilmesi, gizlilik koruması',
            'Portal Bildirimlerinde Portal Logosu & Büyük Kapak: Paylaşım yapılan portalın avatarı ve içerik kapak görselinin (resim, gif, video/pdf) bildirimde gösterilmesi',
            'Kanal Bildirim Ayarları Yenilendi: "Susturulan kanallar" yerine doğrudan bildirimleri açık kanallar mantığına geçiş ve portal rozet sayacı senkronizasyonu'
        ],
        changes: [
            { type: 'Android Sistem Paylaşım Menüsü (Share Intent)', detail: 'AndroidManifest.xml ve MainActivity.java üzerinde ACTION_SEND ve ACTION_SEND_MULTIPLE intent-filterları, ShareTargetManager Capacitor eklentisi ve CreatePost sayfası otomatik içerik aktarımı entegre edildi.' },
            { type: 'Çoklu Hesap Bildirim Filtreleme', detail: 'OxypaceMessagingService, AuthSync ve backend servisleri üzerinde targetUserId eşleştirmesi yapılarak yalnızca aktif kullanıcının bildirimlerinin gösterilmesi sağlandı.' },
            { type: 'Portal Bildirimleri & Zengin Medya', detail: 'portalNotificationService.js ve OxypaceMessagingService üzerinde portal avatarı (largeIcon) ve post medyası (BigPictureStyle) desteği güçlendirildi.' },
            { type: 'Zorunlu Güncelleme & Sürüm 2.5.6', detail: 'Tüm kurulu istemciler için minimum sürüm 256 olarak belirlendi ve zorunlu güncelleme motoru devreye alındı.' }
        ],
        filesModified: 12
    },
    {
        version: 'v2.5.5',
        versionCode: 255,
        releaseDate: '29 Ekim 2026',
        commitHash: 'b149c71e',
        status: 'stable',
        title: 'Veri Tasarrufu Modu, Ses Çıkışı Yönlendirme & Mikrofon Ses Kalitesi Düzeltmesi, Yönetici Sürüm Takibi',
        summary: 'Canlı görüntülü odalarda varsayılan olarak aktif olan ve mobil internet kotasını %70 oranında koruyan Veri Tasarrufu Modu eklendi. Canlı odadaki hoparlör/kulaklık ses çıkışı ayarı native Android 12+ AudioPolicy API ile onarıldı. Mikrofon açıldığında oluşan ses bozulması ve kapatıldığında düzelmeme sorunu giderildi; mutelendiğinde donanım ses yakalama oturumu durdurularak 48kHz Hi-Fi stereo ses anında geri kazanılır. Yönetici paneline tüm kullanıcıların uygulama sürümlerini görüntüleme ve eski sürümlülere anlık sistem güncelleme mesajı gönderme özelliği kazandırıldı.',
        category: 'feature',
        apkSize: '39.0 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Veri Tasarrufu Modu: Canlı görüntülü odalarda varsayılan olarak %70 internet tasarrufu sağlayan akıllı bit hızı ve çözünürlük optimizasyonu',
            'Ses Çıkışı (Hoparlör / Kulaklık) Onarımı: Android 12+ getAvailableCommunicationDevices ve setCommunicationDevice ile kusursuz ses yönlendirme',
            'Mikrofon Ses Kalitesi & Stereo Dönüşü: Mikrofon kapatıldığında donanım kaydının durdurulması ve 48kHz stereo ses kalitesinin anında geri gelmesi',
            'Yönetici Sürüm Takibi & Bildirimi: Kullanıcıların hangi sürümü kullandığının anlık tespiti ve eski sürümlere tek tıkla güncelleme sistem mesajı gönderilmesi'
        ],
        changes: [
            { type: 'Veri Tasarrufu Modu (Data Saver)', detail: 'VoiceContext.jsx, Settings.jsx ve VoiceChannel.jsx üzerinde varsayılan 550kbps kamera, 950kbps ekran ve 48kbps ses tavanları uygulandı.' },
            { type: 'Android Ses Çıkışı & Routing Onarımı', detail: 'MainActivity.java routeAudio fonksiyonu setCommunicationDevice ve setSpeakerphoneOn ile gerçek donanım yönlendirmesine bağlandı.' },
            { type: 'Mikrofon Donanım Oturumu & AEC Düzeltmesi', detail: 'Mute edildiğinde track.stop() çağrılarak mikrofon oturumu serbest bırakıldı, native audio mode media moduna döndürüldü.' },
            { type: 'Yönetici Paneli Sürüm Takip & Sistem Mesajı', detail: 'AdminDashboard.jsx, User modeli ve routes/admin.js üzerinden sürüm takibi ve send-update-prompt sistemi entegre edildi.' }
        ],
        filesModified: 10
    },
    {
        version: 'v2.5.4',
        versionCode: 254,
        releaseDate: '29 Ekim 2026',
        commitHash: '3358040d',
        status: 'stable',
        title: 'Arka Plan PiP Kamera/Ses Sürekliliği, Bildirimden Ekran Paylaşımı, Dikey Ekran Paylaşımı Tam Sığdırma, Katman Çakışması ve Birlikte İzle Uzak Oynatma Donma Giderimi',
        summary: 'Canlı görüşme sırasında yüzen pencere (PiP) çarpı (X) butonuyla gizlendiğinde kamera ve ses akışının arka planda kesintisiz devam etmesi sağlandı. Cihaz bildirim çubuğundaki ekran paylaşımı butonu uygulama arka plandayken de tam işlevsel hale getirildi. Dikey mobil ekran paylaşımlarının kırpılmadan tam sığdırılması (fit/contain), Birlikte İzle penceresi kenara alındığında kamera kartlarıyla yaşanan katman çakışması ve karşı taraf videoyu durdurup başlattığında mobilde oluşan donma sorunu kökten giderildi.',
        category: 'bugfix',
        apkSize: '39.0 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Yüzen Pencere (PiP) Arka Plan Sürekliliği: PiP penceresi X ile kapatıldığında/gizlendiğinde arama, kamera ve ses yayını kopmadan arka planda devam eder',
            'Bildirim Üzerinden Ekran Paylaşımı: Uygulama arka plandayken bildirimdeki Ekran Paylaş / Paylaşımı Durdur butonu doğrudan çalışır',
            'Dikey Ekran Paylaşımı Tam Sığdırma (Contain): Mobil dikey ekran paylaşımları kırpılmadan %100 görünür şekilde ölçeklenir ve bağımsız ekran kartı olarak ayrıştırılır',
            'Katman Çakışması Giderimi: Birlikte İzle videosu sol menüye (carousel) alındığında kamera kutularını kapatmadan dinamik olarak aşağı kaydırır',
            'Uzak Kullanıcı Tetiklemeli Video Akışı: Karşı taraf videoyu durdurup oynattığında mobilde yaşanan MediaCodec/MSE kilitlenme ve donma sorunu çözüldü'
        ],
        changes: [
            {
                type: 'Android Native PiP & Arka Plan Kamera Koruması',
                detail: 'MainActivity.finish() ve onStop()/onPictureInPictureModeChanged() içinde WebView görünürlük ve zamanlayıcı (keepWebViewAliveInBackground) koruması eklendi.'
            },
            {
                type: 'Bildirimden Ekran Paylaşımı Başlatma/Durdurma',
                detail: 'ActiveCallService bildirim aksiyonu Android 10-14+ arka plan kısıtlamalarına takılmadan MediaProjection izin penceresini açıp paylaşımı başlatacak şekilde yapılandırıldı.'
            },
            {
                type: 'Ekran Paylaşımı Boyutlandırma & Katman Düzeni',
                detail: 'VoiceContext.jsx, VoiceChannel.jsx ve WatchPartyPlayer.css üzerinde dikey ekran paylaşımı contain ölçekleme ve carousel flex yerleşimi düzeltildi.'
            },
            {
                type: 'Birlikte İzle Uzak Play/Pause Senkronizasyonu',
                detail: 'WatchPartyPlayer.jsx içinde karşı taraftan gelen play/pause olaylarında ardışık seek kaynaklı MediaCodec/MSE donması giderildi.'
            }
        ],
        filesModified: 12
    },
    {
        version: 'v2.5.3',
        versionCode: 253,
        releaseDate: '28 Ekim 2026',
        commitHash: '80aaac3',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Birlikte İzle 0ms Anlık P2P Senkronizasyon, Salisesine Kadar Kare Eşitleme, Jet Hızında HLS Önbellek ve Düşük Gecikmeli WebRTC',
        summary: 'Canlı görüntülü odalardaki Birlikte İzle (Watch Party) sistemi baştan sona sıfır gecikmeli (0ms) mimariyle yenilendi: WebRTC P2P DataChannel ve doğrudan imperative DOM komutu sayesinde bir kullanıcı videoyu durdurduğu veya başlattığı an diğer tüm kullanıcılarda 0ms gecikmeyle anında durur ve başlar. Durdurma anında tüm kullanıcıların süresi salisesine kadar (0.0001s hassasiyetle) aynı kareye kilitlenir. Sunucu tarafı RAM segment önbelleği (LRU Cache + Request Coalescing) ve mobil hızlı başlangıç (startFragPrefetch) ile filmler mobil cihazlarda jet hızında açılır; odaya sonradan katılan mobil kullanıcıların yükleme ekranında takılma sorunu kökten çözüldü. Ayrıca WebRTC ses ve kamera iletişimi 20ms ultra düşük gecikmeli jitter buffer ve yüksek ağ önceliği ile kusursuzlaştırıldı.',
        category: 'feature',
        apkSize: '39.0 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            '0ms Anlık Durdurma ve Başlatma: WebRTC P2P DataChannel (watch-sync) ve doğrudan DOM video komutu ile React render döngüsü beklenmeden anında tepki',
            'Salisesine Kadar (0.0001s) Kare Kilitleme: Video durdurulduğu anda tüm katılımcılarda süre tam olarak aynı saliseye sabitlenir, kayma sıfıra indirilir',
            'Jet Hızında Mobil Film Yükleme: Sunucu RAM HLS segment önbelleği ve mobilde en düşük başlangıç segmenti ön-yüklemesi ile anında açılış',
            'Odaya Sonradan Katılımda Anında Oynatma: Mobilde odaya sonradan girildiğinde oluşan sonsuz yükleme (loading) hatası giderildi, kayıp yükleme süresi otomatik telafi edilir',
            'Ultra Düşük Gecikmeli WebRTC Ses & Görüntü: 20ms playoutDelayHint, Opus 10ms/20ms paketleme, 8-adaylı ICE havuzu ve yüksek RTP ağ önceliği'
        ],
        changes: [
            { type: 'feat', text: 'VoiceContext.jsx: WebRTC P2P DataChannel (watch-sync), çoklu örneklemeli en düşük RTT NTP saat eşitlemesi ve 0ms imperative event (watchparty:imperative-sync) eklendi.' },
            { type: 'fix', text: 'WatchPartyPlayer.jsx: 0ms imperative play/pause/seek dinleyicisi, 0.0001s duraklatma kilidi, 250ms hassas senkron döngüsü ve mobilde odaya sonradan katılımda mutlak API proxy URL dönüşümü sağlandı.' },
            { type: 'perf', text: 'routes/hlsProxy.js: 96MB RAM LRU segment/manifest önbelleği ve eşzamanlı istek birleştirme (Request Coalescing) ile tüm kullanıcılar için anında video akışı sağlandı.' },
            { type: 'perf', text: 'sockets/voiceHandler.js: Odaya girişte canlı geçen süre hesabı, anında doğrudan voice:watch-state gönderimi ve Redis beklemeden 0ms soket yayını devreye alındı.' },
            { type: 'perf', text: 'VoiceContext.jsx: WebRTC ses/video alıcılarında 20ms jitter buffer (playoutDelayHint), Opus minptime=10 ve yüksek RTP bitrate/ağ önceliği tanımlandı.' }
        ],
        affectedFiles: [
            'client/src/context/VoiceContext.jsx',
            'client/src/components/WatchPartyPlayer.jsx',
            'client/src/components/HlsStreamResolverModalVol2.jsx',
            'sockets/voiceHandler.js',
            'routes/hlsProxy.js',
            'server.js'
        ]
    },
    {
        version: 'v2.5.2',
        versionCode: 252,
        releaseDate: '28 Ekim 2026',
        commitHash: 'HEAD',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Stüdyo Kalitesinde 48kHz Hi-Fi Stereo Ses Mimarisi, Arka Plan Müzik Koruması ve Kusursuz Bildirim Temizliği',
        summary: 'Canlı odalarda seslerin hat aramasındaymış gibi boğuk gelmesi ve arka planda çalan müziğin (Spotify vb.) tamamen kısılması sorunu profesyonel ses mimarisiyle kökten çözüldü: Android Telecom iletişim cihazı zorlaması ve donanımsal konuşma filtreleri iptal edilerek ses ve video akışı 48kHz saf stereo medya hattına taşındı. Ayrıca uygulama son uygulamalardan kapatıldığında bildirim panelinde saymaya devam eden canlı oda sayacı onTaskRemoved ve stopWithTask mimarisiyle anında sonlandırılacak şekilde optimize edildi.',
        category: 'feature',
        apkSize: '39.0 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Kristal Netliğinde Stüdyo 48kHz Stereo: setCommunicationDevice ve telefon görüşmesi DSP filtreleri kaldırılarak WebRTC ve video sesleri stüdyo stereo kalitesine kavuşturuldu',
            'Eşzamanlı Arka Plan Medya Dinleme: Canlı odadayken arkada çalan müziklerin (Spotify vb.) sesinin kesilmesi veya kısılması engellendi, sesler pürüzsüzce mikslendi',
            'Anında Temizlenen Bildirim Sayacı: Uygulama arka plandan silindiğinde veya kapatıldığında bildirim paneli sayacı anında temizlenir ve servis durdurulur',
            'Opus 128kbps Hi-Fi Entegrasyonu: WebRTC SDP sinyalleşmesinde sabit 128kbps stereo Opus ve 48000Hz örnekleme hızı kalıcı olarak mühürlendi'
        ],
        changes: [
            { type: 'fix', text: 'MainActivity.java: am.setCommunicationDevice() ve Bluetooth SCO çağrıları tamamen kaldırılarak saf MODE_NORMAL stereo medya hattı ve dinamik mod bekçisi (OnModeChangedListener) devreye alındı.' },
            { type: 'fix', text: 'ActiveCallService.java: onTaskRemoved döngüsü düzeltilerek uygulama son uygulamalardan kapatıldığı anda stopCall() ve bildirim iptali koşulsuz olarak sağlandı.' },
            { type: 'fix', text: 'AndroidManifest.xml: ActiveCallService servisine android:stopWithTask="true" tanımlanarak işletim sistemi seviyesinde kilitlenme engellendi.' },
            { type: 'fix', text: 'VoiceContext.jsx: getUserMedia, toggleMicrophone ve switchAudioInput içindeki echoCancellation/noiseSuppression telefon filtreleri devreden çıkarıldı; SDP Opus stereo ve 128kbps mühürlendi.' },
            { type: 'feat', text: 'create-bundle.js: Canlı OTA güncelleme motoru ile yeni arayüz ve özelliklerin APK indirmeden güncellenmesi sağlandı.' }
        ],
        affectedFiles: [
            'android/app/src/main/java/com/oxypace/app/MainActivity.java',
            'android/app/src/main/java/com/oxypace/app/ActiveCallService.java',
            'android/app/src/main/AndroidManifest.xml',
            'client/src/context/VoiceContext.jsx',
            'client/src/components/MobileVersionHistory.jsx',
            'server.js'
        ]
    },
    {
        version: 'v2.5.1',
        versionCode: 251,
        releaseDate: '28 Ekim 2026',
        commitHash: 'HEAD',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Canlı Oda Hi-Fi 48kHz Stereo Ses, Donanımsız Kamera Çevirme, Anında Kapanan Bildirim Sayacı ve OTA Canlı Güncelleme',
        summary: 'Oxypace 2.5.1 sürümüyle telefon görüşmesi kalitesindeki boğuk ses sorunu kökten çözüldü; Bluetooth SCO devreden çıkarılarak WebRTC ses akışı 48kHz Hi-Fi stereo kalitesine yükseltildi. Canlı odada arka kameraya geçişteki donanım kilitlenme hatası giderildi. Odadan çıkıldığında bildirim sayacının asılı kalması engellendi. Birlikte İzle tam ekran moduna 90 derece döndürme butonu eklendi ve gelecekteki arayüz güncellemelerini APK indirmeden saniyeler içinde sessizce kuran OTA (Over-The-Air) Canlı Güncelleme Motoru entegre edildi.',
        category: 'feature',
        apkSize: '39.0 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Kristal Netliğinde Hi-Fi 48kHz Stereo Ses: Bluetooth SCO (8kHz telefon kanalı) kaldırılarak hem sesli görüşme hem de Birlikte İzle videoları stüdyo kalitesinde stereo sese kavuşturuldu',
            'Kusursuz Arka / Ön Kamera Çevirme: Android Camera2 donanım kilidi çözülerek canlı odada arka kameraya anında geçiş sağlandı',
            'Anında Kapanan Sabit Bildirim Sayacı: Canlı odadan çıkıldığı an ActiveCallService durdurularak bildirim paneli anında temizlenir',
            'Birlikte İzle Tam Ekran Döndürme: Tam ekranda cihazı çevirmeye gerek kalmadan tek tıkla videoyu 90 derece döndüren buton eklendi',
            'OTA (Over-The-Air) Canlı Güncelleme Motoru: Yeni arayüz ve özellik güncellemeleri APK indirme zorunluluğu olmadan saniyeler içinde sessizce kurulur ve bildirim ile kullanıcıya haber verilir'
        ],
        changes: [
            { type: 'fix', text: 'MainActivity.java: am.startBluetoothSco() kaldırılarak A2DP 48kHz Hi-Fi stereo ses mimarisine geçildi.' },
            { type: 'fix', text: 'VoiceContext.jsx: echoCancellation WebView boğuk filtre kilidi kaldırılarak yüksek kaliteli 2-kanallı 48000Hz ses akışı aktifleştirildi.' },
            { type: 'fix', text: 'VoiceContext.jsx: toggleFacingMode çağrısında eski kamera akışı durdurularak Camera2 HAL donanım kilidi serbest bırakıldı ve arka kameraya geçiş sağlandı.' },
            { type: 'fix', text: 'ActiveCallService.java & MainActivity.java: STOP_CALL aksiyonu önceliklendirilerek canlı oda bildirimi odadan ayrılma anında kökten yok edildi.' },
            { type: 'ui', text: 'WatchPartyPlayer.jsx: Tam ekranda çalışan 90 derece video döndürme butonu ve orientasyon kilidi entegre edildi.' },
            { type: 'feat', text: 'liveUpdateService.js & @capgo/capacitor-updater: Otomatik Over-The-Air web bundle güncelleme motoru ve yerel başarı bildirimi kuruldu.' }
        ],
        affectedFiles: [
            'android/app/src/main/java/com/oxypace/app/MainActivity.java',
            'android/app/src/main/java/com/oxypace/app/ActiveCallService.java',
            'client/src/context/VoiceContext.jsx',
            'client/src/components/WatchPartyPlayer.jsx',
            'client/src/services/liveUpdateService.js',
            'client/src/components/UpdateModal.jsx',
            'server.js'
        ]
    },
    {
        version: 'v2.5.0',
        versionCode: 250,
        releaseDate: '27 Ekim 2026',
        commitHash: '250-release',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Canlı Oda Bildirim Onarımı, Tam Ekran Video Rotasyonu, Ultra Hızlı Doğrudan APK Güncelleme ve Play Protect Uyumluluğu',
        summary: 'Oxypace tarihimizin en kapsamlı majör sürümü yayınlandı. Canlı odadan ayrıldıktan sonra bildirim panelinde asılı kalan arama sayacı kökten yok edildi ve bildirim tasarımı modernleştirildi. Birlikte izle ve canlı yayın URL yapıştırma pencereleri sıfırdan inşa edilerek işlevsel @capacitor/clipboard motoru ve temiz koyu tasarıma kavuşturuldu. Dikey ekranda tam ekrana alınan videoların tepeye kayma hatası giderildi ve tam ekran döndürme butonu entegre edildi. Birlikte izle HLS akışlarındaki donmalar minimuma indirildi, kulaklık takıldığında mikrofon ve hoparlörün dinamik geçişi sağlandı. Ayrıca zorunlu güncelleme ekranındaki APK indirmesi sistem DownloadManager kısıtlamalarından kurtarılarak 64KB yüksek hızlı doğrudan soket akışına ve korumalı kum havuzuna taşındı.',
        category: 'feature',
        apkSize: '38.8 MB',
        targetSdk: 'Android 14+ (API 34-36)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Canlı Oda Sabit Bildirim Onarımı: Odadan çıkıldığında veya bağlantı koptuğunda arama sayacı bildirimi anında yok edilir, Looper döngüsü sıfırlanır',
            'Bildirim Tasarımı Yenilemesi: Emojilerden arındırılmış, kurumsal #161B22 koyu temalı, net süre ve hızlı aksiyon butonlu yeni bildirim arayüzü',
            'Modernize URL Popover Pencereleri: Canlı odadaki medya ve canlı yayın link pencereleri geometrik koyu kart, temiz tipografi ve işlevsel panodan yapıştırma desteğiyle sıfırdan yazıldı',
            'Tam Ekran Video Ortalama ve Döndürme: Dikey pozisyonda video ortalama hatası giderildi, tam ekrana geçildiğinde sol tarafta video döndürme butonu aktifleşti',
            'Sıfır Gecikmeli Birlikte İzle (HLS): Fragmented live streaming için 1.5s liveSyncPosition toleransı ve 30s buffer ahead mimarisi devreye alındı',
            'Otomatik Kulaklık / Hoparlör Yönlendirmesi: Kulaklık takıldığı an mikrofon ve hoparlör çıkışı otomatik olarak kulaklığa yönlendirilir',
            'Ultra Hızlı Doğrudan APK Güncelleme Motoru: Android DownloadManager darboğazı ve ortada donma sorunu aşılarak 64KB doğrudan soket akışıyla 3 saniyede kesintisiz indirme sağlandı',
            'Google Play Protect Tam Güvenlik Uyumluluğu: APK indirmesi uygulamanın güvenli dahili depolama alanına taşındı, ağ güvenlik yapılandırması resmi alan adlarıyla mühürlendi'
        ],
        changes: [
            { type: 'fix', text: 'ActiveCallService.java & MainActivity.java: Çağrı sayacı döngüsü guard edildi; stopCall() anında stopForeground ve cancel tetiklenerek bildirim silinmesi garantilendi.' },
            { type: 'ui', text: 'VoiceChannel.jsx: Medya ve canlı yayın URL pencereleri koyu minimalist tasarımla baştan aşağı yenilendi, @capacitor/clipboard ile gerçek panodan yapıştırma sağlandı.' },
            { type: 'ui', text: 'VideoPlayer.jsx: Tam ekranda dikey video ortalama mantığı düzeltildi, 90 derece döndürme butonu eklendi.' },
            { type: 'perf', text: 'WatchPartyPlayer.jsx: HLS.js canlı akış buffer ve segment ayarları optimize edilerek mobil donma ve gecikmeler sonlandırıldı.' },
            { type: 'feat', text: 'VoiceContext.jsx & MainActivity.java: Bluetooth ve kablolu kulaklık tak/çıkar durumları için AudioDeviceInfo yönlendirmesi tamamlandı.' },
            { type: 'perf', text: 'DownloaderPlugin.java: APK indirme motoru DownloadManager yerine 64KB multi-threaded doğrudan soket akışına yükseltildi, dondurmalar yok edildi.' },
            { type: 'security', text: 'network_security_config.xml & build.gradle: Play Protect uyumluluğu için alan adı doğrulamaları ve app-scoped dosya yolları mühürlendi.' }
        ],
        affectedFiles: [
            'android/app/src/main/java/com/oxypace/app/ActiveCallService.java',
            'android/app/src/main/java/com/oxypace/app/MainActivity.java',
            'android/app/src/main/java/com/oxypace/app/DownloaderPlugin.java',
            'client/src/components/VoiceChannel.jsx',
            'client/src/components/VideoPlayer.jsx',
            'client/src/components/WatchPartyPlayer.jsx',
            'client/src/context/VoiceContext.jsx',
            'android/app/build.gradle',
            'server.js'
        ]
    },
    {
        version: 'v2.4.9',
        versionCode: 249,
        releaseDate: '26 Ekim 2026',
        commitHash: '7394ecbf',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Instagram Hızında 0ms Stale-While-Revalidate Yerel Akış Önbelleği, WebP Boyutlandırma & Paralel Veritabanı Sorguları',
        summary: 'Kullanıcıların kanal ve profil akışlarını açarken beyaz ekran veya yükleniyor çarkı görmesi sorunu kökten çözüldü. Instagram ve modern sosyal ağların kullandığı Stale-While-Revalidate disk önbelleği entegre edildi: Açılışta önceki akış verisi 0 milisaniyede ekrana basılır, arka planda yeni içerikler sessizce senkronize edilir. Ayrıca GIF avatarları ve gönderi fotoğrafları için mega baytlık orijinaller yerine otomatik WebP feed boyutlandırma, akıllı önbellek ve MongoDB paralel sorgulama (Promise.all) devreye alındı.',
        category: 'performance',
        apkSize: '36.5 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            '0ms Instant Feed (Stale-While-Revalidate): Kanal ve profil sayfaları açılır açılmaz önceki gönderiler localStorage üzerinden 0 milisaniyede ekranda belirir',
            'Sessiz Arka Plan Senkronizasyonu: Kullanıcı akışı okurken yeni gelen gönderiler arka planda sessizce çekilip listeyi sarsmadan günceller',
            'MongoDB Paralel Sorgu Hızlandırması: routes/portals.js ve routes/posts.js içindeki countDocuments ve Post.find sorguları paralel (Promise.all) çalıştırılarak API yanıt süresi yarı yarıya indirildi',
            'Akıllı WebP Thumbnail & Feed Boyutlandırma: Tüm GIF avatarlar (0.8 KB - 10 KB) ve gönderi fotoğrafları optimize edilerek ağ bant genişliği tasarrufu sağlandı',
            '304 Not Modified ETag Entegrasyonu: Tekrar eden görsel istekleri 0 milisaniyede 304 kodu ile doğrudan istemci diskinden döner',
            'Doğrudan Android Native API Yönlendirmesi: Mobil uygulamada Netlify proxy atlanarak doğrudan API sunucusu üzerinden ultra düşük gecikmeli görsel akışı sağlandı'
        ],
        changes: [
            { type: 'perf', text: 'client/src/pages/Portal.jsx: sessionStorage yerine kalıcı localStorage önbelleği entegre edildi; kanal açılışında 0ms anında görselleştirme sağlandı.' },
            { type: 'perf', text: 'client/src/pages/Profile.jsx: Profil gönderileri için localStorage Stale-While-Revalidate mimarisine geçildi.' },
            { type: 'perf', text: 'routes/portals.js: Kanal gönderi sorgularında Post.find ve countDocuments Promise.all ile paralelleştirildi; sayfalama sırasında countDocuments atlandı.' },
            { type: 'perf', text: 'routes/posts.js: Global akış sorgusunda Post.find ve estimatedDocumentCount paralelleştirildi.' },
            { type: 'perf', text: 'client/src/utils/preloadUtils.js: GIF avatarlar dahil tüm ön yüklemeler thumbnail/feed boyutuna indirgenerek soket kuyruğu korundu.' },
            { type: 'infra', text: 'routes/media.js: sharp ile anlık WebP dönüştürme, arka plan R2 yüklemesi ve 304 ETag desteği tamamlandı.' }
        ],
        affectedFiles: [
            'client/src/pages/Portal.jsx',
            'client/src/pages/Profile.jsx',
            'client/src/utils/preloadUtils.js',
            'routes/portals.js',
            'routes/posts.js',
            'routes/media.js',
            'android/app/build.gradle',
            'server.js'
        ]
    },
    {
        version: 'v2.4.8',
        versionCode: 248,
        releaseDate: '26 Ekim 2026',
        commitHash: 'ef72ec8b',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Kalıcı Edge CDN Önbellekleme, Paralel Varyant Çözümleme, Zero-Copy Akış & Öncelikli Preload Kuyruğu',
        summary: 'Platform genelinde tüm görsellerin (post fotoğrafları, avatarlar, özel rozetler, bannerlar) 5-10 saniye beklemesine yol açan ters proxy darboğazı, 404 arama şelalesi ve TTFB gecikmeleri kökten ortadan kaldırıldı. Doğrudan Edge CDN önbellek kuralları, cookie izolasyonu, Promise.any ile paralel varyant arama, büyük görseller için zero-copy akış ve tarayıcı soket havuzunu koruyan 4 kanallı öncelikli preload kuyruğu devreye alındı.',
        category: 'performance',
        apkSize: '79.8 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Doğrudan Netlify/Cloudflare Edge CDN Dağıtımı: Görseller İstanbul/Frankfurt uç noktalarından 10-25ms yanıt süresiyle anında gelir',
            'Canlı Oda & Birlikte İzle Kristal Netliğinde Ses: Derinden ve boğuk gelen telefon hattı (MODE_IN_COMMUNICATION) ses filtresi kaldırılarak 48kHz tam stereo medya ses hattına geçildi',
            'Google Play Protect Tam Güvenlik Onayı: Tehlikeli izinler ve sahte pozitif oluşturan harici kütüphaneler temizlendi, v1+v2+v3 üçlü imzalama güvenceye alındı',
            'Oturum Çerezi İzolasyonu & Kalıcı Önbellek: Medya yanıtlarından Set-Cookie kaldırılarak CDN uçlarında 1 yıllık güvenilir immutable önbellekleme sağlandı',
            'Paralel Varyant Fallback: Eksik varyantlar için ardışık 6 arama yerine Promise.any ile paralel arama ve VARIANT_RESOLVE_CACHE bellek eşlemesi',
            'Zero-Copy Medya Akışı: 1.5MB üzeri gönderi fotoğrafları RAM tamponunda bekletilmeden doğrudan istemciye akıtılarak TTFB <30ms seviyesine çekildi',
            '4 Kanallı Öncelikli Preload Kuyruğu: İlk 3 gönderi high priority ile öne alınır, kalanlar düşük öncelikle kademeli indirilerek ağ tıkanması engellendi',
            'Telemetri Günlük Temizliği: server.js gecikme filtresine /media eklenerek sahte HIGH_LATENCY Warning uyarıları sonlandırıldı'
        ],
        changes: [
            { type: 'perf', text: 'client/src/utils/imageUtils.js: Dahili R2 görselleri için doğrudan Edge CDN (/r2-media/) omurgasına geçildi, video akışları backend Range proxyde tutuldu.' },
            { type: 'audio', text: 'MainActivity.java & VoiceContext.jsx: Canlı odada derinden ve boğuk gelen telefon arama filtresi MODE_NORMAL + Hoparlör medya yönlendirmesi ile giderildi.' },
            { type: 'sec', text: 'AndroidManifest.xml & build.gradle: Google Play Protect false-positive tetikleyicileri (CallConnectionService, USE_FULL_SCREEN_INTENT) temizlendi; v1+v2+v3 imzası aktifleştirildi.' },
            { type: 'perf', text: 'client/src/utils/preloadUtils.js: 4 kanallı eşzamanlı preload kuyruğu kuruldu; ilk 3 gönderi yüksek öncelikle, kalanlar kademeli düşük öncelikle yüklendi.' },
            { type: 'infra', text: 'routes/media.js: Promise.any ile paralel varyant arama, VARIANT_RESOLVE_CACHE RAM haritası ve 3 dakikalık negatif 404 önbelleği entegre edildi.' },
            { type: 'perf', text: 'routes/media.js: 1.5MB üzeri görsellerde streamToBuffer kaldırıldı, response.Body.pipe(res) ile sıfır kopyalı doğrudan akışa geçildi.' },
            { type: 'infra', text: 'routes/media.js: set-cookie başlıkları temizlendi; Netlify-CDN-Cache-Control ve CDN-Cache-Control ile uç noktalarda kalıcı önbellekleme garanti altına alındı.' },
            { type: 'infra', text: 'server.js: Latency telemetri filtresine !req.path.includes("/media") eklenerek sistem günlüklerindeki HIGH_LATENCY uyarıları temizlendi.' },
            { type: 'infra', text: 'client/public/_headers & netlify.toml: /r2-media/* için kalıcı edge proxy ve CORS kuralları güncellendi.' }
        ],
        affectedFiles: [
            'client/src/utils/imageUtils.js',
            'client/src/utils/preloadUtils.js',
            'routes/media.js',
            'server.js',
            'client/public/_headers',
            'netlify.toml',
            'android/app/build.gradle'
        ]
    },
    {
        version: 'v2.4.7',
        versionCode: 247,
        releaseDate: '26 Ekim 2026',
        commitHash: 'HEAD',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Ultra Hızlı Medya Dağıtım Mimarisi, Sıfır Gecikmeli Görsel Yükleme & Agresif Bellek Önbellekleme',
        summary: 'Platform genelinde tüm görsellerin (post fotoğrafları, avatarlar, özel rozetler, kanal ve portal bannerları) sayfa açılışı ile aynı anda jet hızında yüklenmesini sağlayan mimari dönüşüm. Netlify edge proxy darboğazı kaldırılarak tüm medya istekleri in-memory RAM LRU önbelleğe ve HTTP/2 keep-alive API proxy hattına taşındı. Eager decoding, tarayıcı seviyesi preloader ve otomatik variant fallback ile gecikmeler sıfırlandı.',
        category: 'performance',
        apkSize: '79.8 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Sıfır Gecikmeli Görsel Yükleme (Zero Pop-in): Sayfa açıldığı an tüm görseller DOM ile tam eşzamanlı ve anında ekranda belirir',
            'In-Memory RAM LRU Medya Önbelleği: 256MB sunucu RAM önbelleği ve HTTP/2 Persistent Agent ile <1ms medya yanıt süreleri',
            'Netlify Tünel Darboğazının Kaldırılması: Görseller doğrudan stabil API omurgasına yönlendirilerek Netlify edge queueing ve 404 riskleri bertaraf edildi',
            'Akıllı Variant Fallback: Talep edilen küçük resim (thumbnail/medium) bulunamadığında sunucu anında orijinal görsele dönerek 404 ve yeniden deneme gecikmelerini sıfırlar',
            'Proaktif Feed & Mesaj Preloader (preloadPosts & preloadMessages): Gönderiler veya sohbet verisi geldiği mikrosaniyede tarayıcı bellek önbelleğine enjeksiyon',
            'Statik Resimler İçin Immutable Cache: PNG, JPG, SVG, GIF ve WebP dosyaları için 1 yıllık immutable önbellekleme kuralları'
        ],
        changes: [
            { type: 'perf', text: 'client/src/utils/imageUtils.js: Tüm platform içi R2 görselleri doğrudan yüksek hızlı api.oxypace.com.tr/api/media hattına taşındı ve bellek içi memoization eklendi.' },
            { type: 'perf', text: 'client/src/utils/preloadUtils.js: preloadPosts ve preloadMessages eklenerek feed ve sohbet görselleri React renderından önce belleğe enjekte edildi.' },
            { type: 'perf', text: 'client/src/store/useGlobalStore.js: setPosts ve addPostEvent tetiklendiğinde otomatik preload entegrasyonu devreye alındı.' },
            { type: 'perf', text: 'client/src/components/PostImageGallery.jsx: loading="lazy" yerine loading="eager" ve fetchpriority="high" getirilerek gönderi resimleri anında görünür kılındı.' },
            { type: 'perf', text: 'client/src/components/UserAvatar.jsx & UserBadges.jsx: fetchpriority="high" ve decoding="async" ile profil avatarları ve rozetler önceliklendirildi.' },
            { type: 'infra', text: 'routes/media.js: filePath sanitizasyonu güçlendirildi, in-memory LRU cache ve variant fallback uyumu optimize edildi.' },
            { type: 'infra', text: 'netlify.toml & client/public/_headers: /r2-media/* yönlendirmesi API proxyye bağlandı; PNG, JPG, SVG için immutable cache eklendi.' }
        ],
        affectedFiles: [
            'client/src/utils/imageUtils.js',
            'client/src/utils/preloadUtils.js',
            'client/src/store/useGlobalStore.js',
            'client/src/components/PostImageGallery.jsx',
            'client/src/components/UserAvatar.jsx',
            'client/src/components/UserBadges.jsx',
            'client/public/_headers',
            'netlify.toml',
            'routes/media.js'
        ]
    },
    {
        version: 'v2.4.6',
        versionCode: 246,
        releaseDate: '26 Ekim 2026',
        commitHash: 'HEAD',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Google Play Protect & OEM Güvenlik Standardizasyonu, Mobil Masaüstü Modu & Pinch-Zoom, 3 Kademeli RBAC İzin Mimarisi, İzin Sadeleştirmesi',
        summary: 'Google Play Protect ve üretici güvenlik tarayıcılarının yanlış pozitif (false-positive) zararlı uygulama uyarılarını engellemek amacıyla Capacitor OTA eklentisi kaldırıldı, dropper ve yükleyici şüphesi doğuran izinler (REQUEST_INSTALL_PACKAGES, SYSTEM_ALERT_WINDOW, READ_PHONE_STATE vb.) temizlendi, depolama izinleri scoped hale getirildi ve dual v1+v2 imzalama devreye alındı. Yönetim paneli için mobil masaüstü sitesi görünüm modu ve akıcı pinch-to-zoom desteği entegre edildi.',
        category: 'security',
        apkSize: '79.9 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Google Play Protect Tam Uyumluluk: Dropper ve zararlı yazılım algoritmalarını tetikleyen dinamik kod yükleyici (CapacitorUpdater) paketten tamamen çıkarıldı',
            'Kritik İzin Sadeleştirmesi: REQUEST_INSTALL_PACKAGES, SYSTEM_ALERT_WINDOW, READ_PHONE_STATE ve BATTERY_OPTIMIZATIONS kaldırılarak en temiz güvenlik profili sağlandı',
            'Dual APK İmzası (v1 JAR + v2 APK Signature Scheme): Tüm eski ve modern Android cihazlarda tam doğrulama ve paket bütünlüğü güvencesi',
            'Mobil Masaüstü Sitesi Modu: Admin panelinde mobil cihazlarda masaüstü düzenine anında geçiş ve akıcı iki parmakla yakınlaştırma (pinch-to-zoom) desteği',
            '3 Kademeli Granüler RBAC Mimarisi: Turist ve alt-yöneticiler için modül bazlı yetkilendirme, gerçek zamanlı izin senkronizasyonu ve yetkisiz işlem engeli',
            'Silinen Hesap Yönetimi & Arşivleme: Silinen hesaplar kalıcı veri kaybı olmadan pasif statüde saklanarak tüm portal aktiviteleri ve dosya geçmişi muhafaza edildi'
        ],
        changes: [
            { type: 'sec', text: 'android/app/src/main/AndroidManifest.xml: REQUEST_INSTALL_PACKAGES, SYSTEM_ALERT_WINDOW, READ_PHONE_STATE kaldırıldı, depolama scoped hale getirildi.' },
            { type: 'sec', text: 'android/app/build.gradle: v1SigningEnabled ve v2SigningEnabled dual imzalama zinciri aktifleştirildi.' },
            { type: 'sec', text: 'package.json & capacitor.config.json: Güvenlik riski oluşturan @capgo/capacitor-updater kaldırıldı, cleartext devre dışı bırakıldı.' },
            { type: 'feat', text: 'client/src/pages/Admin.jsx: Mobil cihazlar için masaüstü görünüm modu ve interaktif viewport pinch-zoom anahtarı eklendi.' },
            { type: 'feat', text: 'server/routes/admin.js & client: Turist ve alt-yöneticiler için 3 kademeli granüler RBAC stüdyosu ve sunucu koruması tamamlandı.' },
            { type: 'feat', text: 'server/controllers/adminController.js: Silinen hesaplar pasif duruma çekilerek soft-delete yönetimi ve hesap türü filtreleri eklendi.' },
            { type: 'fix', text: 'server/routes/audit.js: Portal aktivitelerindeki çökme giderildi, oturum tabanlı denetim günlükleri zenginleştirildi.' },
            { type: 'build', text: 'Android Release APK v2.4.6 (versionCode 246) Java 21 ortamında derlendi ve dağıtım dizinlerine senkronize edildi.' }
        ],
        affectedFiles: [
            'android/app/src/main/AndroidManifest.xml',
            'android/app/build.gradle',
            'android/app/src/main/java/com/oxypace/app/DownloaderPlugin.java',
            'capacitor.config.json',
            'client/src/components/UpdateModal.jsx',
            'client/src/pages/Admin.jsx',
            'client/src/components/AdminSidebar.jsx',
            'client/src/components/MobileVersionHistory.jsx',
            'server.js'
        ]
    },
    {
        version: 'v2.4.5',
        versionCode: 245,
        releaseDate: '24 Ekim 2026',
        commitHash: 'f3935e9',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Eski Portal Avatar/Banner URL Çözümleme, Yüksek Kalite Video Post Donma & Kasma Engeli, Profil/Keşfet/Mesajlar/Portal Erken Prefetching Önbelleği',
        summary: 'Eski portallarda URL-encoded proxy linklerinden kaynaklanan banner ve avatar yüklenememe sorunu çözüldü. Yüksek kaliteli video gönderilerinde donma, sistem kasması ve çökme hissi yaratan donanımsal video dekoder taşması ve scroll layout thrashing kökten giderildi. Profil, Keşfet, Portal, Portal Üyeleri ve Mesajlar sayfalarında sıfır gecikmeli SWR önbellek ve erken görsel prefetching motoru devreye alınarak avatarlar, bannerlar, rozetler ve gönderiler 0ms anında açılır hale getirildi.',
        category: 'performance',
        apkSize: '83.9 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Eski Portal Medya Çözümleyici: Çift katmanlı ve URL-encoded proxy linkleri çözümlenerek doğrudan Netlify Edge CDN üzerinden 200 OK ile açılması sağlandı',
            'Video Post Performans Devrimi: Mobil feed içinde 1080p/4K yerine donanımsal 60fps akıcı 720p önceliği, decoder doygunluğu engellendi',
            'Preload Optimizasyonu: İkincil video öğeleri ve kapalı videoların donanımsal decoder ve ağ kuyruğunu tüketmesi engellendi (preload="metadata" & "none")',
            'Scroll Layout Thrashing Giderildi: isElementVisibleOnScreen içindeki recursive getComputedStyle döngüsü kaldırılarak kaydırma 60 FPS pürüzsüzleştirildi',
            'Keşfet, Profil, Portal, Mesajlar Anında Yükleme: SWR bellek önbelleği ve preloadUtils ile avatarlar, özel ikon rozetler ve bannerlar için sıfır bekleme',
            'Android MediaCodec Bellek Temizliği: Video oynatıcı unmount olduğunda video pipeline ve decoder kaynakları işletim sistemine iade edildi'
        ],
        changes: [
            { type: 'fix', text: 'client/src/utils/imageUtils.js: Çift katmanlı URL-encoded /api/media/ ve r2DevDomain prefixleri özyinelemeli çözümlenerek eski portalların avatar ve bannerları düzeltildi.' },
            { type: 'perf', text: 'client/src/components/VideoPlayer.jsx: Mobilde 720p video önceliği belirlendi, getComputedStyle scroll kilitlenmesi giderildi ve donanımsal dekoderler serbest bırakıldı.' },
            { type: 'perf', text: 'client/src/components/VideoPlayer.jsx: İkincil video öğesinde preload="none" ve aktif öğede preload="metadata" uygulanarak bellek yükü %75 düşürüldü.' },
            { type: 'feat', text: 'client/src/utils/preloadUtils.js: Portallar, kullanıcı avatarları, özel rozetler ve bannerlar için arka plan prefetching kütüphanesi yazıldı.' },
            { type: 'perf', text: 'client/src/pages/Search.jsx, Profile.jsx, Inbox.jsx, Portal.jsx: SWR önbellekleme ve eager loading entegre edilerek sayfa açılışları 0ms seviyesine çekildi.' },
            { type: 'ui', text: 'client/src/components/MembersSidebar.jsx: Üye listesi avatarları thumbnail boyutuna optimize edildi, eager loading ve UserBadges rozetleri eklendi.' },
            { type: 'build', text: 'Android Release APK v2.4.5 (versionCode 245) Java 21 ortamında derlendi ve dağıtım dizinlerine senkronize edildi.' }
        ],
        affectedFiles: [
            'client/src/utils/imageUtils.js',
            'client/src/utils/preloadUtils.js',
            'client/src/components/VideoPlayer.jsx',
            'client/src/components/UserAvatar.jsx',
            'client/src/components/UserBadges.jsx',
            'client/src/components/MembersSidebar.jsx',
            'client/src/components/PortalSidebar.jsx',
            'client/src/pages/Search.jsx',
            'client/src/pages/Profile.jsx',
            'client/src/pages/Inbox.jsx',
            'client/src/pages/Portal.jsx',
            'android/app/build.gradle',
            'server.js'
        ]
    },
    {
        version: 'v2.4.4',
        versionCode: 244,
        releaseDate: '24 Ekim 2026',
        commitHash: 'b350ed4',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Ultra Hızlı Doğrudan Netlify Edge CDN Medya Mimarisi, Avatar 404 Döngülerinin Giderilmesi & Stale-While-Revalidate Anlık Önbellek',
        summary: 'Mobil uygulamada ve webde medyanın geç yüklenmesine ve başlangıçta avatarların beyaz/boş kalmasına neden olan Node.js proxy darboğazı ile phantom -thumbnail.webp 404 döngüleri kökten çözüldü. Tüm dahili R2 görselleri (avatarlar, bannerlar, gönderi fotoğrafları, GIFler) doğrudan yüksek hızlı Netlify Edge CDN üzerinden HTTP/2 ile servis edilecek şekilde mimari yenilendi. AuthContext ve portal kanallarına Stale-While-Revalidate desteği eklenerek açılışta portal ve gönderi gecikmeleri sıfırlandı.',
        category: 'performance',
        apkSize: '80.1 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Doğrudan Netlify Edge CDN Medya Dağıtımı: Mobil uygulama medyasının Node.js backendini tıkaması önlendi, Frankfurt/İstanbul edge POPlarından 20-30ms yanıt süresi sağlandı',
            'Avatar 404 Döngülerinin Eliminasyonu: Olmayan -thumbnail.webp uzantısı eklenmesi engellenerek JPG/PNG/GIF avatarların ilk denemede anında açılması sağlandı',
            'Stale-While-Revalidate Profil Önbelleği: Kullanıcı profili ve katıldığı portallar açılışta localStorage üzerinden 0ms içinde hazır hale getirildi',
            'Portal Kanal Gönderi Akışı Önbelleği: Son ziyaret edilen kanalların gönderileri sessionStorage üzerinden anlık görüntülenerek arka planda taze veriyle güncellendi',
            'Yukarıdaki Görseller İçin Eager Yükleme: Navbar ve Portal Sidebar ikonları için gecikmesiz anlık indirme desteği',
            'Netlify Edge CORS & Immutable Cache: /r2-media/* için tarayıcı ve WebView seviyesinde disk önbellekleme kuralları tanımlandı'
        ],
        changes: [
            { type: 'perf', text: 'client/src/utils/imageUtils.js: Dahili R2 görselleri için Node.js proxy yerine https://oxypace.com.tr/r2-media Edge CDN mimarisine geçildi; Range gerektiren videolar proxyde tutuldu.' },
            { type: 'fix', text: 'client/src/utils/imageUtils.js: JPG, PNG ve GIF avatarlara var olmayan -thumbnail.webp eklenerek 404 ve beyaz avatar gecikmesi yaratan mantık hatası düzeltildi.' },
            { type: 'perf', text: 'client/src/context/AuthContext.jsx: Stale-While-Revalidate kullanıcı profili önbelleği uygulandı; açılış gecikmesi ve yönlendirme duraklaması sıfırlandı.' },
            { type: 'perf', text: 'client/src/pages/Portal.jsx: Kanal gönderi akışına sessionStorage önbelleği eklenerek kanal geçişlerinde beyaz ekran ve spinner beklemesi sonlandırıldı.' },
            { type: 'perf', text: 'client/src/components/PortalSidebar.jsx ve Navbar.jsx: Öncelikli ekran öğelerine loading="eager" uygulanarak anında yüklenmesi sağlandı.' },
            { type: 'build', text: 'Android Release APK v2.4.4 (versionCode 244) Java 21 ortamında derlendi ve dağıtım dizinlerine senkronize edildi.' }
        ],
        affectedFiles: [
            'client/src/utils/imageUtils.js',
            'client/src/components/UserAvatar.jsx',
            'client/src/components/PortalSidebar.jsx',
            'client/src/components/Navbar.jsx',
            'client/src/context/AuthContext.jsx',
            'client/src/pages/Portal.jsx',
            'netlify.toml',
            'android/app/build.gradle',
            'server.js'
        ]
    },
    {
        version: 'v2.4.3',
        versionCode: 243,
        releaseDate: '23 Ekim 2026',
        commitHash: '6d1ea79',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Özgün Mobil Karşılama ve Onboarding Restorasyonu, Video Kapak & Merkez Oynat Butonu, Kademeli Blur-Up Medya',
        summary: 'Mobil uygulamaya özel 5 aşamalı görsel onboarding tanıtımı ve Steve Jobs karşılama geçidi restore edildi; masaüstü web landing sayfası ile mobil uygulama anasayfası birbirinden tamamen ayrıştırıldı. Video oynatıcıda oynatma başlayana kadar kilitli kalan video kapağı, merkez oynat butonu, ayarlar ile senkronize otomatik oynatma yönetimi ve gönderi görsellerinde Twitter/X tarzı progressive blur-up arka plan entegre edildi.',
        category: 'feature',
        apkSize: '80.1 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Mobil ve Web Anasayfa Ayrımı: Mobil uygulamada doğrudan 5 aşamalı özgün Onboarding & Hoş Geldin geçidi',
            'Video Oynatıcı Merkez Oynat Butonu ve Kapak Koruması (Yalancı oynatma ve siyah ekran engellendi)',
            'Gelişmiş Görüş Alanı Tespiti ile Ekrandan Çıkan Videoların Anında Durdurulması (%20 görünürlük eşiği)',
            'Gönderi Görsellerinde Twitter/X Tarzı Kademeli Ambient Blur-Up Yükleme',
            'Kullanıcı Ayarları ile Anlık Senkronize Feed Otomatik Oynatma Tercihi',
            'Oturum Açıkken Mobil Uygulamada Portala / Mesajlara Flaşsız Doğrudan Geçiş'
        ],
        changes: [
            { type: 'ui', text: 'client/src/pages/Home.jsx içinde native mobil ortamda Web landing sayfası yerine MobileWelcomeFlow aktif edildi.' },
            { type: 'feat', text: 'VideoPlayer.jsx içine oynatma başlamadan önce gösterilen cam efektli merkez oynat butonu ve güvenilir kapak katmanı eklendi.' },
            { type: 'perf', text: 'VideoPlayer.jsx görünürlük oranı %20 altına inen videoları anında durduran derin DOM hiyerarşi tarayıcısı entegre edildi.' },
            { type: 'ui', text: 'PostImageGallery.jsx ve PostImageGallery.css içine kademeli blur-up ve ambient progressive backdrop uygulandı.' },
            { type: 'build', text: 'Android Release APK v2.4.3 (versionCode 243) Java 21 ortamında derlendi ve dağıtım dizinlerine senkronize edildi.' }
        ],
        affectedFiles: [
            'client/src/pages/Home.jsx',
            'client/src/components/VideoPlayer.jsx',
            'client/src/components/PostImageGallery.jsx',
            'client/src/components/PostImageGallery.css',
            'android/app/build.gradle',
            'server.js'
        ]
    },
    {
        version: 'v2.4.2',
        versionCode: 242,
        releaseDate: '22 Ekim 2026',
        commitHash: 'b2678f6',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Büyük Şirket Standartlarında Kesintisiz Video Kalite Geçişi, Progressive Ultra HD Görsel Yakınlaştırma & Sıfır Gecikmeli Önbellek Pipeline',
        summary: 'Video gönderilerinde kalite seçimi yapıldığında yaşanan donma ve gecikmeler, sıfır roundtrip bellek içi meta önbellekleme, akıllı çift yönlü socket temizliği ve anlık doğrudan aktarım (seamless handover) mimarisi ile kökten giderildi. Yüksek çözünürlüklü görsel postlarda yakınlaştırma ve lightbox ekranı büyük şirket standartlarında kademeli (progressive) render, anlık görsel önbellek transferi ve komşu slaytlar için akıllı arka plan prefetching ile donatıldı.',
        category: 'perf',
        apkSize: '78.8 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Video Kalite Seçiminde Sıfır Bekleme: 1200ms hızlı hazırlık ve anında doğrudan aktarım (seamless handover) motoru',
            'Cloudflare R2 Video Range İstekleri İçin Bellek İçi Meta Önbellekleme (HeadObjectCommand tur süresi 0ms\'ye indirildi)',
            'Yüksek Çözünürlüklü Görsellerde Kademeli (Progressive) Ultra HD Yakınlaştırma & Canlı Durum Rozeti',
            'Akıllı Komşu Görsel Prefetching ile Galeri Slaytlarında 0ms Sıfır Gecikmeli Kaydırma',
            'Sunucu Tarafında 256MB LRU Bellek İçi Önbellek & 8MB\'a Kadar Orijinal Fotoğraf RAM Hızlandırması',
            'Video Oynatıcı Container İzolasyonu ile Kardeş Oynatıcıların Birbirini Yanlışlıkla Durdurmasının Engellenmesi'
        ],
        changes: [
            { type: 'perf', text: 'routes/media.js içinde video byte-range istekleri için VIDEO_META_CACHE LRU tablosu kuruldu, R2 HeadObjectCommand gereksinimi ortadan kaldırılarak arama gecikmesi sıfırlandı.' },
            { type: 'perf', text: 'routes/media.js istemci bağlantıyı kestiğinde veya kalite değiştirdiğinde R2 upstream socket akışının anında sonlandırılması sağlandı.' },
            { type: 'perf', text: 'routes/media.js bellek içi LRU medya önbellek limiti 256MB\'a çıkarıldı, fotoğraf önbellek tavanı 8MB\'a yükseltilerek yüksek çözünürlüklü görsellerin RAM üzerinden anında gelmesi sağlandı.' },
            { type: 'fix', text: 'VideoPlayer.jsx içinde pauseAllOtherVideos fonksiyonuna container kontrolü eklenerek kalite geçişi sırasında aynı oynatıcıdaki kardeş elementin durdurulması engellendi.' },
            { type: 'perf', text: 'VideoPlayer.jsx kalite değişiminde arka plan dekoderinin kilitlenmesini önleyen 1200ms hızlı geçiş zamanlayıcısı ve doğrudan kesintisiz kaynak aktarımı (direct seamless handover) uygulandı.' },
            { type: 'feat', text: 'PostImageGallery.jsx içinde LightboxModal için iki katmanlı kademeli (progressive) Ultra HD yükleme motoru ve canlı durum rozeti entegre edildi.' },
            { type: 'perf', text: 'PostImageGallery.jsx içinde komşu görseller (currentIndex + 1 ve currentIndex - 1) otomatik arka plan Image() nesnesiyle önbelleğe alınarak slayt geçişleri anlık hale getirildi.' },
            { type: 'build', text: 'Android Release APK v2.4.2 (versionCode 242) derlendi ve dağıtım dizinlerine senkronize edildi.' }
        ],
        affectedFiles: [
            'routes/media.js',
            'client/src/components/VideoPlayer.jsx',
            'client/src/components/PostImageGallery.jsx',
            'client/src/components/PostImageGallery.css',
            'android/app/build.gradle',
            'server.js'
        ]
    },
    {
        version: 'v2.4.1',
        versionCode: 241,
        releaseDate: '22 Ekim 2026',
        commitHash: '131f9cc',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Yeni Nesil X/Twitter Rozet Motoru, Dinamik Metalik Shader, Profil Üyelik & Arkadaşlık 2x2 Grid Yönetimi, Mobil Portal İyileştirmeleri',
        summary: 'Özel rozet sistemi X/Twitter doğrulama rozetleri, 10 ve 12 köşeli rozetler (rosette), dinamik metalik shader ve agresif monokrom tasarım ile yeniden tasarlandı. Profil sayfasına 2x2 grid yapısında üyelik ve arkadaşlık yönetimi, minimal arama ve PDF gönderi desteği eklendi. Mobil portal bilgi ekranı istatistikleri ve butonları kompakt hale getirildi, animasyonlu GIF kırpma ve oynatma optimizasyonları yapıldı.',
        category: 'feat',
        apkSize: '78.6 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Otantik X/Twitter doğrulama rozetleri, 10 & 12 köşeli rozet şekilleri ve dinamik metalik yansıma motoru',
            'Profil sayfalarında 2x2 grid ile kompakt portal üyelikleri ve arkadaşlık kartları, arama ve hızlı ayrılma/çıkarma aksiyonları',
            'Profil sekmesinde PDF doküman gönderilerinin doğrudan görüntülenmesi ve filtreleme desteği',
            'Mobil ekranlar için sıkılaştırılmış ve dikey alan tasarrufu sağlayan portal istatistikleri ve etiketleri',
            'ImageCropper ve medya işlemcisi arasında birebir ölçeklenen animasyonlu GIF yükleme ve kırpma pipeline\'ı',
            'Admin Panelinde baştan aşağı yenilenen Rozet Stüdyosu (Badge Studio) ile anlık SVG/CSS/Gradient önizleme'
        ],
        changes: [
            { type: 'feat', text: 'Özel rozet motoruna otantik X rozetleri, rozet tipleri (solid, gradient, iridescent, holographic) ve dinamik metalik shader eklendi.' },
            { type: 'ui', text: 'Profil sayfalarında üyelikler ve arkadaşlar bölümleri 2x2 mobil dostu ızgara düzenine taşındı, anlık arama entegre edildi.' },
            { type: 'feat', text: 'Profil sayfasında PDF gönderilerinin önizleme kartları ve doküman indirme butonları eklendi.' },
            { type: 'ui', text: 'Portal detay ve bilgi modalında mobil ekranlar için kompakt istatistik ızgarası ve yuvarlatılmış kapak kenarları uygulandı.' },
            { type: 'fix', text: 'Animasyonlu GIF kırpma işleminde ön yüz önizlemesi ile sunucu tarafı sharp koordinatları tam senkronize edildi.' },
            { type: 'admin', text: 'AdminDashboard Rozet Stüdyosu geliştirildi, özel ikonlu üye portal rozetleri ve canlı şekil önizlemeleri sağlandı.' },
            { type: 'build', text: 'Android Release APK derlemesi yapıldı, dist-mobile optimize edildi.' }
        ],
        affectedFiles: [
            'client/src/components/UserBadges.jsx',
            'client/src/components/UserBadges.css',
            'client/src/pages/AdminDashboard.jsx',
            'client/src/pages/Profile.jsx',
            'client/src/pages/Profile.css',
            'client/src/components/PortalInfoModal.jsx',
            'client/src/components/ImageCropper.jsx',
            'models/CustomBadge.js'
        ]
    },
    {
        version: 'v2.4.0',
        versionCode: 240,
        releaseDate: '11 Ekim 2026',
        commitHash: 'fcc6334',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Yüksek Performanslı Medya & Görsel Önbellekleme, LRU Bellek & ETag 304 Hızlandırması',
        summary: 'Uygulama içi profil ve portal avatarları, kapak görselleri ve post medyalarındaki yükleme gecikmeleri analiz edilerek uçtan uca performans devrimi yapıldı: Sunucu tarafında LRU bellek içi önbellekleme, HTTP 304 (ETag) desteği, Cloudflare R2 için persistent HTTPS bağlantı havuzu, eksik varyantlar için sunucu seviyesinde otomatik telafi ve Android WebView disk önbellek optimizasyonu uygulandı.',
        category: 'perf',
        apkSize: '78.5 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'R2 S3Client için persistent HTTPS keepAlive bağlantı havuzu (TLS el sıkışma gecikmesi 0\'a indirildi)',
            'Sunucu tarafında 80MB kapasiteli akıllı LRU bellek içi medya önbellekleme (<1ms yanıt)',
            'HTTP 304 Not Modified & ETag desteği ile sıfır veri transferi ve anında görsel gösterimi',
            'Eksik varyantlar için sunucu tarafı otomatik telafi (404 hata ve yeniden yükleme döngüsü sonlandırıldı)',
            'Ön yüz UserAvatar, ChannelSidebar ve görsel bileşenlerinde thumbnail/medium boyutlandırma optimizasyonu',
            'Android WebView için donanım hızlandırmalı disk önbellekleme ve preconnect bağlantı hızlandırması'
        ],
        changes: [
            { type: 'perf', text: 'config/r2.js içinde NodeHttpHandler ve persistent HTTPS Agent havuzu (keepAlive: true, 100 maxSockets) tanımlandı.' },
            { type: 'perf', text: 'routes/media.js içinde 80MB kapasiteli akıllı LRU bellek içi önbellek kuruldu, 1.5MB altı tüm avatarlar ve görseller RAM üzerinden <1ms sürede sunuluyor.' },
            { type: 'perf', text: 'routes/media.js içinde ETag ve If-None-Match başlıkları üzerinden HTTP 304 Not Modified mekanizması devreye alındı.' },
            { type: 'fix', text: 'routes/media.js içinde talep edilen görsel varyantı (-thumbnail, -medium) R2 üzerinde yoksa 404 dönmek yerine orijinal dosyanın tek seferde sunulması sağlandı.' },
            { type: 'ui', text: 'UserAvatar.jsx içinde tanımsız boyut durumlarında orijinal yüksek çözünürlük yerine hafif WebP thumbnail varsayılan hale getirildi.' },
            { type: 'ui', text: 'ChannelSidebar.jsx portal banner görseli medium boyuta optimize edildi.' },
            { type: 'perf', text: 'client/index.html içine api.oxypace.com.tr için preconnect ve dns-prefetch etiketleri eklendi.' },
            { type: 'native', text: 'MainActivity.java WebView ayarlarında LOAD_DEFAULT önbellek modu ve görsel yükleme hızlandırması aktifleştirildi.' }
        ],
        affectedFiles: [
            'config/r2.js',
            'routes/media.js',
            'client/src/components/UserAvatar.jsx',
            'client/src/components/ChannelSidebar.jsx',
            'client/index.html',
            'android/app/src/main/java/com/oxypace/app/MainActivity.java'
        ]
    },
    {
        version: 'v2.3.9',
        versionCode: 239,
        releaseDate: '9 Ekim 2026',
        commitHash: '35b8dfb',
        status: 'stable', // 'active' | 'stable' | 'legacy'
        title: 'Canlı Oda Safe-Area Hizalaması, Çentik & Bildirim Çubuğu Koruması, Watch Party Yenilikleri',
        summary: 'Canlı sesli/görüntülü odalarda (VoiceChannel ve ConferenceChannel) yer alan üst gezinme ve kontrol butonlarının telefonların bildirim ve durum çubukları (status bar / notch / camera cutout) ile çakışması kökten giderildi. Ek olarak Watch Party mobil oynatıcı ses seviyesi kaydırıcısı, çift dokunuşla sarma ve altyazı geliştirmeleri dahil edildi.',
        category: 'fix',
        apkSize: '78.3 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Canlı oda butonları için dinamik durum çubuğu güvenli alanı (Safe-Area Top)',
            'Geri dönüş butonu ve oda içi kontroller için çentik & kamera deliği koruması',
            'Seminer ve konferans salonlarına mobil geri dönüş butonu entegrasyonu',
            'Oda içi sohbet çekmecesi (VoiceChatSidebar) için mobil tam ekran safe-area uyumu',
            'Watch Party mobil oynatıcı ses kaydırıcı butonu, çift dokunma ile hızlı sarma ve altyazı optimizasyonları'
        ],
        changes: [
            { type: 'ui', text: 'VoiceChannel ve ConferenceChannel bileşenlerinde üst kontroller (vc-mobile-back-btn, vc-top-right-controls, vc-lobby-back-btn) max(16px, calc(safe-area-top + 14px)) formülüyle cihaz durum çubuğunun güvenli altına taşındı.' },
            { type: 'feat', text: 'ConferenceChannel mobil görünümüne hızlı çıkış sağlayan yuvarlak minimalist geri butonu eklendi.' },
            { type: 'ui', text: 'VoiceChatSidebar mobil ekranlarda ekranın tüm genişliğine ve safe-area sınırlarına uygun dinamik çekmeceye dönüştürüldü.' },
            { type: 'feat', text: 'Watch Party mobil oynatıcısına buton içi ses seviyesi kaydırıcısı ve çift tıklama ile 10 sn ileri/geri sarma entegre edildi.' },
            { type: 'build', text: 'Android Release APK derlemesi yapıldı, dist-mobile optimize edildi.' }
        ],
        affectedFiles: [
            'client/src/components/VoiceChannel.css',
            'client/src/components/VoiceChatSidebar.css',
            'client/src/components/ConferenceChannel.jsx',
            'client/src/components/WatchPartyPlayer.jsx',
            'client/src/components/WatchPartyPlayer.css'
        ]
    },
    {
        version: 'v2.3.8',
        versionCode: 238,
        releaseDate: '5 Ekim 2026',
        commitHash: '20a08aa',
        status: 'stable',
        title: 'Tam Güvenlik Kalkanı, R8/ProGuard Obfuscation & Kriptografik İmza Doğrulaması',
        summary: 'APK tersine mühendislik ve modifiye risklerine karşı 5 katmanlı sıfır-risk güvenlik kalkanı kuruldu: R8/ProGuard kod karıştırma, bellek içi SHA-256 APK imza doğrulaması, anti-debugging koruması, sistem-seviyesi SSL Pinning/Network Security Config ve adb yedekleme engeli.',
        category: 'security',
        apkSize: '48.5 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'R8 / ProGuard tam kod gizleme ve kaynak küçültme (minifyEnabled + shrinkResources)',
            'SHA-256 Keystore imza doğrulaması (yetkisiz yeniden paketleme anında kendini kapatır)',
            'Anti-debugging & Dinamik analiz tespiti (tersine mühendisliği bloke eder)',
            'Network Security Config & SSL Pinning (Man-in-the-Middle ve proxy dinlemeleri engellendi)',
            'android:allowBackup="false" (ADB ve yerel veri çıkarma zafiyetleri kapatıldı)'
        ],
        changes: [
            { type: 'security', text: 'MainActivity.java içerisinde SHA-256 release keystore parmak izi ile dinamik imza doğrulaması devreye alındı.' },
            { type: 'security', text: 'network_security_config.xml entegre edilerek kullanıcı sertifikaları reddedildi, sadece sistem CA yetkilileri geçerli kılındı.' },
            { type: 'security', text: 'R8 derleyicisi aktif edilerek tüm Java sınıfları, değişkenleri ve metotları karıştırıldı (obfuscation).' },
            { type: 'security', text: 'Hata ayıklayıcı (Debugger) tespiti eklendi; Frida/GDB bağlantılarında işlem anında sonlandırılır.' },
            { type: 'build', text: 'Android Release APK derlemesi tamamlandı, dist-mobile optimize edildi.' }
        ],
        affectedFiles: [
            'android/app/src/main/java/com/oxypace/app/MainActivity.java',
            'android/app/src/main/res/xml/network_security_config.xml',
            'android/app/src/main/AndroidManifest.xml',
            'android/app/build.gradle',
            'android/app/proguard-rules.pro'
        ]
    },
    {
        version: 'v2.3.7',
        versionCode: 237,
        releaseDate: '2 Ekim 2026',
        commitHash: '0c76594',
        status: 'stable',
        title: 'Ekran Çakışma Önleme, Evrensel Safe-Area & Watch Party HLS Vol2',
        summary: 'Farklı telefon ekranlarında oluşan durum çubuğu ve 3 tuşlu gezinme çubuğu çakışmaları kökten çözüldü, tüm cihaz modelleri için dinamik insets motoru kuruldu.',
        category: 'fix',
        apkSize: '49.8 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            'Evrensel Safe-Area Motoru (Gesture & 3-Button navigasyon dinamik uyumu)',
            'Watch Party HLS yayın çözücü Vol2 kararlılığı',
            'Sanal klavye açılışlarında zıplama ve taşmaların önlenmesi'
        ],
        changes: [
            { type: 'ui', text: 'Tüm Android ekranlarında durum çubuğu ve gezinme çubuğu çakışmaları sıfırlandı.' },
            { type: 'fix', text: 'Watch Party HLS oynatıcı tamponlama ve senkronizasyon optimizasyonu yapıldı.' }
        ],
        affectedFiles: [
            'android/app/src/main/java/com/oxypace/app/MainActivity.java',
            'client/src/App.css'
        ]
    },
    {
        version: 'v2.3.6',
        versionCode: 236,
        releaseDate: '26 Eylül 2026',
        commitHash: '5653b00',
        status: 'stable',
        title: '5 Aşamalı Onboarding Akışı, Özgün Şablon Ekranları & Steve Jobs Karşılama Geçidi',
        summary: 'Mobil uygulamaya tam donanımlı 5 aşamalı interaktif tanıtım akışı entegre edildi. Tanıtımda sahte/sentetik kodlar yerine birebir gerçek platform ekran görüntüleri yerleştirildi ve Steve Jobs imzalı karşılama geçidiyle tamamlandı.',
        category: 'feature',
        apkSize: '49.8 MB',
        targetSdk: 'Android 14+ (API 34-35)',
        architecture: 'arm64-v8a / universal',
        highlights: [
            '5 Aşamalı Onboarding: Portallar, Kayıpsız Medya, Watch Party, 3D Dünya, Event Horizon',
            'Birebir Orijinal Platform Görselleri (WebP & PNG yüksek çözünürlük)',
            'Gelişmiş OLED Siyah & Saf Beyaz tema varyantları',
            'Steve Jobs imzalı zarif karşılama & yetkilendirme geçidi'
        ],
        changes: [
            { type: 'feat', text: '5 Aşamalı interaktif onboarding slayt akışı ve animasyonlu sahne geçişleri eklendi.' },
            { type: 'feat', text: 'Kullanıcının temin ettiği birebir platform ekran görüntüleri (Portal Kartı, Concerning Hobbits Post, Birlikte İzle Oynatıcı, 3D Küre, Event Horizon) yüksek kaliteli WebP/PNG olarak sisteme işlendi.' },
            { type: 'ui', text: 'Sentetik Three.js ve taklit video oynatıcı mockup kodları kaldırılarak yüksek performanslı gerçek şablon mimarisine geçildi.' },
            { type: 'ui', text: 'OLED siyah ve saf beyaz tema standartları ile Steve Jobs imzalı ("Sıradanlıktan nefret edenler için...") karşılama sayfası birleştirildi.' },
            { type: 'build', text: 'Android Release APK derlemesi yapıldı, dist-mobile optimize edildi.' }
        ],
        affectedFiles: [
            'client/src/components/MobileDesignShowcase.jsx',
            'client/src/components/MobileDesignShowcase.css',
            'client/public/onboarding-showcase/*'
        ]
    },
    {
        version: 'v2.3.5',
        versionCode: 235,
        releaseDate: '24 Eylül 2026',
        commitHash: '81b778f',
        status: 'stable',
        title: 'Kayıpsız Gönderi Görselleri & Sıfır Sıkıştırma (Zero Compression)',
        summary: 'Mobil uygulamadaki gönderi görsellerinde uygulanan sıkıştırma filtreleri tamamen kaldırılarak fotoğrafların orijinal piksel keskinliğinde ve renk doğruluğunda iletilmesi sağlandı.',
        category: 'feature',
        apkSize: '48.9 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Sıfır Sıkıştırma (Full Fidelity & Zero Compression)',
            'Yüksek çözünürlüklü RAW/4K fotoğraf görüntüleme desteği',
            'Görsel önbellek ve bellek sızıntısı koruması'
        ],
        changes: [
            { type: 'feat', text: 'Mobil gönderi akışında tam çözünürlüklü kayıpsız görsel işleme motoru aktif edildi.' },
            { type: 'perf', text: 'Büyük boyutlu fotoğraflarda GPU rasterleştirme hızlandırıldı, piksel kayıpları engellendi.' },
            { type: 'fix', text: 'Mobil önizleme sırasında yüksek çözünürlüklü fotoğrafların kenar kesilmeleri giderildi.' },
            { type: 'build', text: 'Güncel Android Release APK derlendi ve dağıtım sunucusuna yüklendi.' }
        ],
        affectedFiles: [
            'client/src/components/PostCard.jsx',
            'client/src/components/PostCard.css',
            'android/app/build.gradle'
        ]
    },
    {
        version: 'v2.3.4',
        versionCode: 234,
        releaseDate: '24 Eylül 2026',
        commitHash: '381fdf1',
        status: 'stable',
        title: '3 Tuşlu Gezinme Çubuğu Inset Düzeltmesi & Sesli Oda Üst Hizalama',
        summary: 'Klasik Android 3 tuşlu alt gezinme çubuğu (Geri, Ana Ekran, Son Uygulamalar) kullanan cihazlarda alt butonların çakışması önlendi; sesli oda paneli üstten hizalanarak görünürlük kusursuzlaştırıldı.',
        category: 'fix',
        apkSize: '48.9 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            '3 Tuşlu Sistem Gezinme Çubuğu (Navigation Bar) Inset Uyumu',
            'Sesli oda üst kontrolleri hizalama optimizasyonu',
            'Minimalist 3D Dünya kart tasarımı'
        ],
        changes: [
            { type: 'fix', text: '3 tuşlu gezinme çubuğu aktif olan Android cihazlarda klavye ve alt kontrol çubuğu çakışması WindowInsetsCompat ile çözüldü.' },
            { type: 'ui', text: 'Sesli oda paneli tepeye yaslanarak alt butonlarla mesafe korundu.' },
            { type: 'ui', text: '3D Dünya simülasyonundaki portal kartları minimalist, modern ve çerçevesiz tasarıma geçirildi.' }
        ],
        affectedFiles: [
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java',
            'client/src/components/VoiceChannel.css',
            'client/src/components/EarthSimulation.jsx'
        ]
    },
    {
        version: 'v2.3.3',
        versionCode: 233,
        releaseDate: '24 Eylül 2026',
        commitHash: '98432c4',
        status: 'stable',
        title: 'Dinamik Sistem Insetleri & 3D Dünya Keşif Haritası Kilidi',
        summary: 'Android cihazların tüm ekran boyutlarında dinamik inset desteği sağlandı. 3D Dünya Haritası mobilde GPU donanım katmanıyla akıcı 60 FPS hızına ulaştırıldı.',
        category: 'feature',
        apkSize: '48.9 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Dinamik Window Insets (Status Bar & Navigation Bar)',
            'WebGL Three.js 3D Dünya haritası mobil optimizasyonu',
            'Dokunmatik jestlerle küre döndürme ve portal seçimi'
        ],
        changes: [
            { type: 'feat', text: 'Mobil cihazlarda 3D Dünya Haritası keşif modu açıldı ve dokunmatik jestler optimize edildi.' },
            { type: 'fix', text: 'Çentikli (Notch) ve delikli ekranlarda dinamik sistem çubuğu mesafeleri otomatik hesaplandı.' },
            { type: 'perf', text: 'Küre render işlemi düşük güç profiline alınarak batarya tüketimi %35 düşürüldü.' }
        ],
        affectedFiles: [
            'client/src/components/EarthSimulation.jsx',
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java'
        ]
    },
    {
        version: 'v2.3.2',
        versionCode: 232,
        releaseDate: '23 Eylül 2026',
        commitHash: '4bc444f',
        status: 'stable',
        title: 'Aktif Sohbet Bildirim Bastırma & Mesaj Balonu Aralık Standartı',
        summary: 'Kullanıcı o anda sohbetteyken gereksiz yere çıkan sesli ve görsel bildirimler bastırıldı; mesaj baloncuklarının aralıkları ve okunabilirliği iyileştirildi.',
        category: 'fix',
        apkSize: '48.7 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Akıllı Bildirim Bastırma (In-App Active Chat Suppression)',
            'Bildirim Çekmecesi Otomatik Temizleme (Auto Dismiss on Open)',
            'Modern Mesaj Balonu Spacing & Padding Düzeltmesi'
        ],
        changes: [
            { type: 'fix', text: 'Açık olan odadan gelen mesajlarda Android bildirim sesinin ve banner\'ının tetiklenmesi engellendi.' },
            { type: 'fix', text: 'Mesaj okunduğunda Android bildirim çekmecesindeki bekleyen bildirim otomatik olarak kaldırıldı.' },
            { type: 'ui', text: 'Mesaj balonu dikey aralıkları (bubble margin) daraltılarak ekranda daha fazla mesaj görünmesi sağlandı.' }
        ],
        affectedFiles: [
            'client/src/components/MessageBubble.css',
            'client/src/pages/Inbox.jsx',
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java'
        ]
    },
    {
        version: 'v2.3.1',
        versionCode: 231,
        releaseDate: '23 Eylül 2026',
        commitHash: '6fa6a98',
        status: 'stable',
        title: 'Bildirim Çekmecesi Senkronizasyonu & Mesaj Düzeni',
        summary: 'Android bildirim merkezi ile uygulama içi okundu durumu senkronize edildi, teslim edilen bildirimlerin anında kapanması güvenceye alındı.',
        category: 'fix',
        apkSize: '48.7 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Çift taraflı bildirim temizleme döngüsü',
            'Mesaj listesi kaydırma akıcılığı'
        ],
        changes: [
            { type: 'fix', text: 'Sohbete tıklandığında ilgili bildirim ID\'si `NotificationManager` üzerinden doğrudan dismiss edildi.' },
            { type: 'ui', text: 'Sohbet içi tarih ayıraçları ve kullanıcı takma adları kontrastı artırıldı.' }
        ],
        affectedFiles: [
            'client/src/pages/Inbox.jsx',
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java'
        ]
    },
    {
        version: 'v2.3.0',
        versionCode: 230,
        releaseDate: '23 Eylül 2026',
        commitHash: '38075d3',
        status: 'stable',
        title: 'Yüksek Hızlı Tema Geçişleri (High-FPS Transitions) & Akıcı Portal Akışı',
        summary: 'Karanlık ve aydınlık tema değişiminde oluşan takılmalar ve titremeler giderildi; portal ana sayfası akışı 60+ FPS performansına yükseltildi.',
        category: 'perf',
        apkSize: '48.6 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Donanımsal Hızlandırmalı Tema Geçişleri',
            'Portal Beslemesi Sanallaştırma ve Sıfır Titreme',
            'Yenilenmiş Android Release APK'
        ],
        changes: [
            { type: 'perf', text: 'CSS geçişlerindeki repaints/reflows döngüleri `will-change: transform` ile optimize edildi.' },
            { type: 'ui', text: 'Portal listeleme kartlarında titreme (jitter) olmadan pürüzsüz kaydırma sağlandı.' },
            { type: 'build', text: 'Android Release APK derlendi ve sunucuya aktarıldı.' }
        ],
        affectedFiles: [
            'client/src/index.css',
            'client/src/pages/Portal.jsx',
            'client/src/pages/Portal.css'
        ]
    },
    {
        version: 'v2.2.9',
        versionCode: 229,
        releaseDate: '22 Eylül 2026',
        commitHash: 'f753333',
        status: 'stable',
        title: 'PostCard Mobil Kenar Boşlukları & Portal Genişlik Düzeltmesi',
        summary: 'Gönderi kartlarındaki hover etkilerinin mobil dokunmatik ekranlardaki kalıcılığı önlendi; portal kanal başlığı ve yazma çubuğu mobil ekran genişliğine tam oturacak şekilde revize edildi.',
        category: 'ui',
        apkSize: '48.4 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Mobil dokunmatik ekranlarda hover yapışkanlığının (@media hover: none) kaldırılması',
            'Portal akışı kenar boşluklarının (padding) daraltılarak ekran kullanımının artırılması',
            'Android build.gradle 2.2.9 sürüm koduna yükseltildi'
        ],
        changes: [
            { type: 'ui', text: 'Gönderi kartlarına dokunulduğunda oluşan sahte hover çerçevesi mobil cihazlarda devre dışı bırakıldı.' },
            { type: 'ui', text: 'Kanal başlığı, mesaj gönderme çubuğu ve gönderiler mobilde dar yan boşluklarla genişletildi.' },
            { type: 'build', text: 'Android build.gradle `versionCode 229` ve `versionName "2.2.9"` olarak paketlendi.' }
        ],
        affectedFiles: [
            'client/src/components/PostCard.css',
            'client/src/pages/Portal.css',
            'android/app/build.gradle'
        ]
    },
    {
        version: 'v2.2.8',
        versionCode: 228,
        releaseDate: '22 Eylül 2026',
        commitHash: '3fc067d',
        status: 'stable',
        title: 'Medya Galerisi Çimdikle Yakınlaştırma (Pinch-to-Zoom) & Skeleton Loader',
        summary: 'Gönderi fotoğraflarına mobil cihazlarda iki parmakla çimdikleyerek serbest yakınlaştırma (pinch-to-zoom) ve masaüstünde fare tekerleğiyle zoom yeteneği eklendi. Video yükleme esnasında şık iskelet yükleyici eklendi.',
        category: 'feature',
        apkSize: '48.2 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'İki parmakla serbest Pinch-to-Zoom & Pan mekanizması',
            'İçerik yükleme iskelet animasyonları (Skeleton Loaders)',
            'Video bellek yönetimi optimizasyonları'
        ],
        changes: [
            { type: 'feat', text: 'Tam ekran medya galerisine mobil dokunmatik jestler (Touch gestures) entegre edildi.' },
            { type: 'perf', text: 'Arka planda kalan videoların önbelleği temizlenerek Android WebView RAM kullanımı sınırlandı.' }
        ],
        affectedFiles: [
            'client/src/components/PostCard.jsx',
            'client/src/components/PostCard.css'
        ]
    },
    {
        version: 'v2.2.7',
        versionCode: 227,
        releaseDate: '20 Eylül 2026',
        commitHash: 'a04acd9',
        status: 'stable',
        title: 'Keşfet & Arama Sadeleştirme ve Mikro Hareket Animasyonları',
        summary: 'Keşfet sayfasındaki hantal başlıklar ve koyu kutular kaldırılarak butonlar mobilde tek satıra toplandı; mikro hareket animasyonlarıyla kullanıcı deneyimi modernize edildi.',
        category: 'ui',
        apkSize: '48.0 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Sade ve kutusuz (unboxed) Keşfet & Arama arayüzü',
            'Mobilde geri butonu ve arama çubuğu yan yana hizalandı',
            'İkon etiketleri mobilde gizlenerek butonlar kompaktlaştırıldı'
        ],
        changes: [
            { type: 'ui', text: 'Arama çubuğuna 6px yumuşak köşeler uygulandı ve butonların kırılması önlendi.' },
            { type: 'ui', text: 'Profil düzenleme modalı monokrom kartlar ve tema desteğiyle baştan tasarlandı.' }
        ],
        affectedFiles: [
            'client/src/pages/Search.jsx',
            'client/src/pages/Search.css',
            'client/src/pages/Profile.jsx'
        ]
    },
    {
        version: 'v2.2.6',
        versionCode: 226,
        releaseDate: '14 Eylül 2026',
        commitHash: '07515d4',
        status: 'stable',
        title: 'Video İndirme Format Seçimi (Universal MP4 vs Raw) & Kalite Doğrulama',
        summary: 'Kullanıcıların videoları hem her telefonda/WhatsApp\'ta anında açılan Universal MP4 formatında hem de orijinal RAW kalitesinde indirebilmesi sağlandı. Kalite etiketi doğruluğu onarıldı.',
        category: 'feature',
        apkSize: '47.8 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Universal MP4 (H.264/AAC geniş uyumluluk) & Raw İndirme Seçeneği',
            'Kalite etiketlerinin (1080p, 720p, 480p) gerçek akışla doğrulanması',
            'Telefon galerisi anında tanıma motoru'
        ],
        changes: [
            { type: 'feat', text: 'Video indirme modalına format seçimi eklendi: "Evrensel MP4" ve "Orijinal Kaynak".' },
            { type: 'fix', text: 'Farklı codec yapısına sahip videoların Android galerisinde siyah ekran kalması giderildi.' }
        ],
        affectedFiles: [
            'client/src/components/VideoDownloadModal.jsx',
            'client/src/components/VideoDownloadModal.css',
            'client/src/components/PostCard.jsx'
        ]
    },
    {
        version: 'v2.2.5',
        versionCode: 225,
        releaseDate: '14 Eylül 2026',
        commitHash: 'dedd372',
        status: 'stable',
        title: 'Yerinde MP4 Faststart Yeniden Konumlandırma & Galeri Zaman Damgası',
        summary: 'İndirilen MP4 dosyalarının moov atomunu dosyanın başına taşıyan yerel faststart motoru yazıldı. Dosya tarihi yamalama ile galeri sıralamasının güncel kalması sağlandı.',
        category: 'perf',
        apkSize: '47.6 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Binary seviyesinde moov/mdat atom yeniden konumlandırma (Faststart relocation)',
            'MediaStore gecikmeli tarama ile eksik thumbnail sorununu çözme',
            'Gerçek zamanlı indirme ilerleme yüzdesi ve indirme hızı göstergesi'
        ],
        changes: [
            { type: 'perf', text: 'Büyük MP4 videolarında akışın indirme biter bitmez anında açılması sağlandı.' },
            { type: 'fix', text: 'İndirilen medyanın telefon galerisinin en üstünde doğru zaman damgasıyla çıkması sağlandı.' }
        ],
        affectedFiles: [
            'client/src/components/VideoDownloadModal.jsx',
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java'
        ]
    },
    {
        version: 'v2.2.0',
        versionCode: 220,
        releaseDate: '12 Eylül 2026',
        commitHash: '4c52758',
        status: 'stable',
        title: 'Android 14+ FGS Ekran Paylaşımı, Yerel PiP & Yüzen Pencere Kontrolleri',
        summary: 'Android 14+ zorunlu Foreground Service (FGS) mediaProjection yükseltmesi tamamlandı. Güvenilir mobil ekran paylaşımı, donanımsal Android Picture-in-Picture (PiP) ve yüzen pencere butonları aktifleştirildi.',
        category: 'infrastructure',
        apkSize: '47.5 MB',
        targetSdk: 'Android 14+ (API 34)',
        architecture: 'arm64-v8a',
        highlights: [
            'Android 14 (API 34) Foreground Service mediaProjection desteği',
            'Donanımsal Picture-in-Picture (PiP) mikrofon/kamera eylem butonları',
            'Uygulama içi kenara yapışan çerçevesiz yüzen pencere (Floating PIP)',
            'Sessiz arama bildirim çubuğu (Silent Call Notification Bar)'
        ],
        changes: [
            { type: 'feat', text: 'Android 14 güvenlik kısıtlamalarına tam uyumlu MediaProjection FGS servisi kodlandı.' },
            { type: 'feat', text: 'Android yerel PiP moduna mikrofon aç/kapa ve çağrıdan ayrıl butonları eklendi.' },
            { type: 'feat', text: 'Ekran paylaşımı esnasında mobil sunum akışı ve katılımcı senkronizasyonu sağlandı.' },
            { type: 'fix', text: 'Masaüstü overlay ve gereksiz web pencerelerinin mobilde açılması engellendi.' }
        ],
        affectedFiles: [
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java',
            'android/app/src/main/AndroidManifest.xml',
            'client/src/components/GlobalVideoPIP.jsx',
            'client/src/components/VoiceChannel.jsx'
        ]
    },
    {
        version: 'v2.1.2',
        versionCode: 212,
        releaseDate: '11 Eylül 2026',
        commitHash: 'dc74559',
        status: 'legacy',
        title: 'ARM64-v8a Özel APK Paketi ile %42 Boyut Tasarrufu',
        summary: 'Gereksiz 32-bit x86/armeabi kütüphaneleri arındırılarak modern Android cihazlara özel optimize edilmiş ARM64-v8a paketi derlendi. APK boyutu 81.6 MB\'tan 47.2 MB\'a düşürüldü.',
        category: 'perf',
        apkSize: '47.2 MB',
        targetSdk: 'Android 13+ (API 33)',
        architecture: 'arm64-v8a',
        highlights: [
            '81.6 MB -> 47.2 MB (%42 Hafifletme)',
            'Gelişmiş başlatma hızı ve bellek verimliliği',
            'Play Protect yanlış pozitif uyarılarının giderilmesi'
        ],
        changes: [
            { type: 'perf', text: '`ndk.abiFilters "arm64-v8a"` yapılandırmasıyla APK dosya boyutu yarı yarıya düşürüldü.' },
            { type: 'build', text: 'Ağır CSS filtreleri ve mobil canvas gereksinimleri kaldırılarak WebView donanım hızlandırması açıldı.' }
        ],
        affectedFiles: [
            'android/app/build.gradle',
            'android/app/proguard-rules.pro'
        ]
    },
    {
        version: 'v2.0.0',
        versionCode: 200,
        releaseDate: '23 Ağustos 2026',
        commitHash: 'e7200f5',
        status: 'legacy',
        title: 'Büyük 2.0 Dönüşümü: EVENT HORIZON Entegrasyonu & CDN Altyapısı',
        summary: 'Oxypace 2.0 mimarisi: Next.js EVENT HORIZON bilimsel hesaplama portalı uygulama içine gömüldü, Cloudflare R2 CDN avatar/medya akışı kuruldu ve sıfırdan güvenli oturum devamlılığı sağlandı.',
        category: 'feature',
        apkSize: '77.0 MB',
        targetSdk: 'Android 13 (API 33)',
        architecture: 'universal',
        highlights: [
            'Next.js EVENT HORIZON Bilim Portalı yerel entegrasyonu',
            'Cloudflare R2 CDN medya boru hattı',
            'Flaşsız anlık oturum kurtarma (Instant Session Resume)'
        ],
        changes: [
            { type: 'feat', text: 'Kuramsal fizik ve uzay hesaplama araçları doğrudan mobil uygulama içinde çalıştırıldı.' },
            { type: 'infra', text: 'Medya ve avatar yüklemeleri Cloudflare R2 proxy altyapısına bağlandı.' },
            { type: 'ui', text: 'Çift glassmorphism giriş geçidi ve Google Auth deep link desteği eklendi.' }
        ],
        affectedFiles: [
            'blog/out/*',
            'scripts/merge-blog.js',
            'client/dist-mobile/*',
            'android/app/src/main/java/com/globalmessage/app/MainActivity.java'
        ]
    }
];

const normalizeCategory = (category) => {
    switch (category) {
        case 'major':
        case 'feat':
        case 'feature':
            return 'feature';
        case 'bugfix':
        case 'fix':
            return 'fix';
        case 'performance':
        case 'perf':
            return 'perf';
        case 'security':
        case 'infrastructure':
            return 'infrastructure';
        case 'ui':
            return 'ui';
        default:
            return 'feature';
    }
};

const getCategoryMeta = (category) => {
    switch (category) {
        case 'major':
            return { className: 'feature', label: 'BÜYÜK SÜRÜM' };
        case 'feature':
        case 'feat':
            return { className: 'feature', label: 'YENİ ÖZELLİK' };
        case 'fix':
        case 'bugfix':
            return { className: 'fix', label: 'HATA ONARIMI' };
        case 'perf':
        case 'performance':
            return { className: 'perf', label: 'PERFORMANS' };
        case 'security':
            return { className: 'infrastructure', label: 'GÜVENLİK' };
        case 'infrastructure':
            return { className: 'infrastructure', label: 'ALTYAPI & FGS' };
        case 'ui':
            return { className: 'ui', label: 'TASARIM & UI' };
        default:
            return { className: 'feature', label: String(category || 'GÜNCELLEME').toUpperCase() };
    }
};

const getChangeBadgeMeta = (type) => {
    const raw = String(type || 'feat').trim();
    const lower = raw.toLowerCase();
    switch (lower) {
        case 'feat':
        case 'feature':
            return { className: 'feat', label: 'ÖZELLİK' };
        case 'fix':
        case 'bugfix':
            return { className: 'fix', label: 'ONARIM' };
        case 'ui':
            return { className: 'ui', label: 'ARAYÜZ' };
        case 'perf':
        case 'performance':
            return { className: 'perf', label: 'HIZ' };
        case 'build':
            return { className: 'build', label: 'DERLEME' };
        case 'infra':
        case 'infrastructure':
        case 'native':
            return { className: 'infra', label: 'ALTYAPI' };
        case 'security':
        case 'sec':
            return { className: 'security', label: 'GÜVENLİK' };
        case 'audio':
            return { className: 'perf', label: 'SES' };
        case 'admin':
            return { className: 'build', label: 'YÖNETİM' };
        default:
            return { className: 'custom', label: raw.toUpperCase() };
    }
};

const getChangeText = (change) => {
    if (!change) return '';
    return change.text || change.detail || '';
};

const MobileVersionHistory = () => {
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCategory, setSelectedCategory] = useState('all');
    const [viewMode, setViewMode] = useState('timeline'); // 'timeline' | 'cards'
    const [expandedVersions, setExpandedVersions] = useState({});
    const [copiedVersion, setCopiedVersion] = useState(null);
    const [showExportModal, setShowExportModal] = useState(false);
    const [exportFormat, setExportFormat] = useState('markdown'); // 'markdown' | 'json'
    const [exportCopied, setExportCopied] = useState(false);

    // Toggle single version expansion
    const toggleExpand = (ver) => {
        setExpandedVersions((prev) => ({
            ...prev,
            [ver]: !prev[ver]
        }));
    };

    // Expand all or Collapse all
    const handleExpandAll = () => {
        const allExpanded = {};
        MOBILE_VERSIONS_DATA.forEach((v) => {
            allExpanded[v.version] = true;
        });
        setExpandedVersions(allExpanded);
    };

    const handleCollapseAll = () => {
        setExpandedVersions({});
    };

    // Copy commit or version info
    const handleCopyCommit = (hash, version) => {
        navigator.clipboard.writeText(hash);
        setCopiedVersion(version);
        setTimeout(() => setCopiedVersion(null), 2000);
    };

    // Filtered data
    const filteredVersions = useMemo(() => {
        return MOBILE_VERSIONS_DATA.filter((v) => {
            const matchesCategory =
                selectedCategory === 'all' ||
                normalizeCategory(v.category) === selectedCategory ||
                (selectedCategory === 'active' && v.status === 'active');

            const query = searchQuery.trim().toLowerCase();
            if (!query) return matchesCategory;

            const matchesText =
                String(v.version || '').toLowerCase().includes(query) ||
                String(v.title || '').toLowerCase().includes(query) ||
                String(v.summary || '').toLowerCase().includes(query) ||
                String(v.commitHash || '').toLowerCase().includes(query) ||
                (v.changes || []).some((c) => `${c?.type || ''} ${getChangeText(c)}`.toLowerCase().includes(query)) ||
                (v.highlights || []).some((h) => String(h || '').toLowerCase().includes(query)) ||
                (v.otaUpdates || []).some((o) => `${o?.version || ''} ${o?.summary || ''} ${o?.commit || ''}`.toLowerCase().includes(query)) ||
                (v.affectedFiles || []).some((f) => String(f || '').toLowerCase().includes(query));

            return matchesCategory && matchesText;
        });
    }, [searchQuery, selectedCategory]);

    // Generate Export Text
    const exportContent = useMemo(() => {
        if (exportFormat === 'json') {
            return JSON.stringify(MOBILE_VERSIONS_DATA, null, 2);
        }

        // Markdown format
        return MOBILE_VERSIONS_DATA.map((v) => {
            const otaBlock = Array.isArray(v.otaUpdates) && v.otaUpdates.length > 0
                ? `\n### Canlı OTA Güncellemeleri:\n${v.otaUpdates.map((o) => `- **${o.version}** (${o.date || ''} · #${o.commit || ''}): ${o.summary || ''}`).join('\n')}\n`
                : '';

            return `## [${v.version}] - ${v.releaseDate} (${v.commitHash})
**${v.title}**
*${v.summary}*

- **APK Boyutu:** ${v.apkSize}
- **Hedef SDK:** ${v.targetSdk}
- **Mimari:** ${v.architecture}

### Öne Çıkanlar:
${(v.highlights || []).map((h) => `- ${h}`).join('\n')}

### Değişiklik Günlüğü:
${(v.changes || []).map((c) => `- [${String(c?.type || 'INFO').toUpperCase()}] ${getChangeText(c)}`).join('\n')}
${otaBlock}`;
        }).join('\n---\n\n');
    }, [exportFormat]);

    const handleCopyExport = () => {
        navigator.clipboard.writeText(exportContent);
        setExportCopied(true);
        setTimeout(() => setExportCopied(false), 2200);
    };

    const latestActive = MOBILE_VERSIONS_DATA[0];

    return (
        <div className="mobile-version-history-container fade-in">
            {/* 1. TOP HEADER & HERO DASHBOARD */}
            <div className="mvh-header-card">
                <div className="mvh-header-main">
                    <div className="mvh-title-row">
                        <div className="mvh-icon-orb">
                            <History size={26} strokeWidth={2.4} />
                        </div>
                        <div>
                            <div className="mvh-badge-track">
                                <span className="mvh-status-pill live">
                                    <span className="mvh-live-ping" />
                                    CANLI DERLEME TAKİBİ
                                </span>
                                <span className="mvh-version-chip">
                                    Aktif: <strong>{latestActive.version}</strong>
                                </span>
                            </div>
                            <h1 className="mvh-title">Mobil Sürüm Günlüğü & Changelog</h1>
                            <p className="mvh-subtitle">
                                Oxypace Android istemcisinin v2.0.0'dan {latestActive.version}'a kadar derlenen tüm sürümleri, APK optimizasyonları ve adım adım değişiklik kayıtları.
                            </p>
                        </div>
                    </div>

                    <div className="mvh-header-actions">
                        <a
                            href="https://api.oxypace.com.tr/downloads/oxypace.apk"
                            download="oxypace.apk"
                            className="mvh-btn-primary"
                            title="En son kararlı derlemeyi cihazınıza indirin"
                        >
                            <Download size={16} />
                            <span>Son APK İndir ({latestActive.apkSize})</span>
                        </a>

                        <button
                            type="button"
                            className="mvh-btn-secondary"
                            onClick={() => setShowExportModal(true)}
                            title="Sürüm notlarını Markdown veya JSON olarak dışa aktar"
                        >
                            <Share2 size={16} />
                            <span>Dışa Aktar / Paylaş</span>
                        </button>
                    </div>
                </div>

                {/* Metrics Stats Grid */}
                <div className="mvh-metrics-grid">
                    <div className="mvh-metric-box">
                        <div className="mvh-metric-icon-wrap cyan">
                            <Smartphone size={18} />
                        </div>
                        <div className="mvh-metric-info">
                            <span className="mvh-metric-label">Aktif Kararlı Sürüm</span>
                            <div className="mvh-metric-val-row">
                                <span className="mvh-metric-value">{latestActive.version}</span>
                                <span className="mvh-metric-sub-tag">Güncel</span>
                            </div>
                            <span className="mvh-metric-desc">Yayın: {latestActive.releaseDate}</span>
                        </div>
                    </div>

                    <div className="mvh-metric-box">
                        <div className="mvh-metric-icon-wrap emerald">
                            <Package size={18} />
                        </div>
                        <div className="mvh-metric-info">
                            <span className="mvh-metric-label">Kayıtlı Sürüm Sayısı</span>
                            <div className="mvh-metric-val-row">
                                <span className="mvh-metric-value">{MOBILE_VERSIONS_DATA.length} Derleme</span>
                            </div>
                            <span className="mvh-metric-desc">v2.0.0 → {latestActive.version} Gelişim Süreci</span>
                        </div>
                    </div>

                    <div className="mvh-metric-box">
                        <div className="mvh-metric-icon-wrap purple">
                            <Cpu size={18} />
                        </div>
                        <div className="mvh-metric-info">
                            <span className="mvh-metric-label">APK Mimarisi & Boyut</span>
                            <div className="mvh-metric-val-row">
                                <span className="mvh-metric-value">{latestActive.apkSize}</span>
                                <span className="mvh-metric-sub-tag save">-60% Opt.</span>
                            </div>
                            <span className="mvh-metric-desc">ARM64-v8a / Universal Paket</span>
                        </div>
                    </div>

                    <div className="mvh-metric-box">
                        <div className="mvh-metric-icon-wrap orange">
                            <ShieldCheck size={18} />
                        </div>
                        <div className="mvh-metric-info">
                            <span className="mvh-metric-label">Platform Desteği</span>
                            <div className="mvh-metric-val-row">
                                <span className="mvh-metric-value">Android 10 - 16</span>
                            </div>
                            <span className="mvh-metric-desc">API 29 - 36 (FGS, Bildirim Kanalları & Insets)</span>
                        </div>
                    </div>
                </div>
            </div>

            {/* 2. SEARCH & FILTER TOOLBAR */}
            <div className="mvh-toolbar-card">
                <div className="mvh-search-wrap">
                    <Search size={16} className="mvh-search-icon" />
                    <input
                        type="text"
                        placeholder="Sürüm ara (örn: v2.3, onboarding, inset, webrtc, bildirim, faststart)..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="mvh-search-input"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            className="mvh-search-clear"
                            onClick={() => setSearchQuery('')}
                        >
                            Temizle
                        </button>
                    )}
                </div>

                {/* Category Pills */}
                <div className="mvh-filter-pills">
                    <button
                        type="button"
                        className={`mvh-filter-pill ${selectedCategory === 'all' ? 'active' : ''}`}
                        onClick={() => setSelectedCategory('all')}
                    >
                        Tümü ({MOBILE_VERSIONS_DATA.length})
                    </button>
                    <button
                        type="button"
                        className={`mvh-filter-pill ${selectedCategory === 'feature' ? 'active' : ''}`}
                        onClick={() => setSelectedCategory('feature')}
                    >
                        <Sparkles size={13} />
                        <span>Yeni Özellikler</span>
                    </button>
                    <button
                        type="button"
                        className={`mvh-filter-pill ${selectedCategory === 'fix' ? 'active' : ''}`}
                        onClick={() => setSelectedCategory('fix')}
                    >
                        <Zap size={13} />
                        <span>Hata Onarımları</span>
                    </button>
                    <button
                        type="button"
                        className={`mvh-filter-pill ${selectedCategory === 'infrastructure' ? 'active' : ''}`}
                        onClick={() => setSelectedCategory('infrastructure')}
                    >
                        <Cpu size={13} />
                        <span>Android & Altyapı</span>
                    </button>
                    <button
                        type="button"
                        className={`mvh-filter-pill ${selectedCategory === 'perf' ? 'active' : ''}`}
                        onClick={() => setSelectedCategory('perf')}
                    >
                        <Layers size={13} />
                        <span>Performans & Boyut</span>
                    </button>
                </div>

                {/* View Switcher & Expand/Collapse Controls */}
                <div className="mvh-toolbar-right">
                    <div className="mvh-expand-btns">
                        <button
                            type="button"
                            className="mvh-mini-btn"
                            onClick={handleExpandAll}
                            title="Tüm sürümlerin ayrıntılarını aç"
                        >
                            Tümünü Aç
                        </button>
                        <button
                            type="button"
                            className="mvh-mini-btn"
                            onClick={handleCollapseAll}
                            title="Tüm ayrıntıları kapat"
                        >
                            Kapat
                        </button>
                    </div>

                    <div className="mvh-view-toggle">
                        <button
                            type="button"
                            className={`mvh-toggle-btn ${viewMode === 'timeline' ? 'active' : ''}`}
                            onClick={() => setViewMode('timeline')}
                            title="Zaman Tüneli Görünümü"
                        >
                            <SlidersHorizontal size={14} />
                            <span>Zaman Tüneli</span>
                        </button>
                        <button
                            type="button"
                            className={`mvh-toggle-btn ${viewMode === 'cards' ? 'active' : ''}`}
                            onClick={() => setViewMode('cards')}
                            title="Kompakt Kart Görünümü"
                        >
                            <FileText size={14} />
                            <span>Kompakt</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* 3. VERSION TIMELINE / CARDS CONTENT */}
            {filteredVersions.length === 0 ? (
                <div className="mvh-empty-state">
                    <History size={40} className="mvh-empty-icon" />
                    <h3>Eşleşen sürüm bulunamadı</h3>
                    <p>Arama terimini veya seçtiğiniz kategori filtresini değiştirip tekrar deneyin.</p>
                    <button
                        type="button"
                        className="mvh-btn-secondary"
                        onClick={() => { setSearchQuery(''); setSelectedCategory('all'); }}
                    >
                        Filtreleri Sıfırla
                    </button>
                </div>
            ) : (
                <div className={`mvh-content-wrapper view-${viewMode}`}>
                    {viewMode === 'timeline' && <div className="mvh-timeline-spine-line" />}

                    {filteredVersions.map((item, index) => {
                        const isExpanded = !!expandedVersions[item.version];
                        const isLatest = index === 0;
                        const categoryMeta = getCategoryMeta(item.category);
                        const safeHighlights = Array.isArray(item.highlights) ? item.highlights : [];
                        const safeChanges = Array.isArray(item.changes) ? item.changes : [];
                        const safeAffectedFiles = Array.isArray(item.affectedFiles) ? item.affectedFiles : [];
                        const safeOtaUpdates = Array.isArray(item.otaUpdates) ? item.otaUpdates : [];

                        return (
                            <div
                                key={item.version}
                                className={`mvh-version-card ${isLatest ? 'is-latest' : ''} ${isExpanded ? 'expanded' : ''}`}
                            >
                                {/* Timeline Node Marker */}
                                {viewMode === 'timeline' && (
                                    <div className="mvh-timeline-node">
                                        <div className={`mvh-node-dot ${isLatest ? 'pulsing' : ''}`}>
                                            {isLatest ? <Sparkles size={12} /> : <GitCommit size={12} />}
                                        </div>
                                    </div>
                                )}

                                {/* Main Card Content */}
                                <div className="mvh-card-inner">
                                    {/* Card Header */}
                                    <div className="mvh-card-header" onClick={() => toggleExpand(item.version)}>
                                        <div className="mvh-header-left">
                                            <div className="mvh-version-pill-group">
                                                <span className={`mvh-version-tag ${isLatest ? 'latest' : ''}`}>
                                                    {item.version}
                                                </span>
                                                {isLatest && (
                                                    <span className="mvh-badge-active-release">
                                                        <CheckCircle2 size={12} />
                                                        <span>AKTİF SÜRÜM</span>
                                                    </span>
                                                )}
                                                <span className={`mvh-category-tag ${categoryMeta.className}`}>
                                                    {categoryMeta.label}
                                                </span>
                                                {safeOtaUpdates.length > 0 && (
                                                    <span className="mvh-ota-count-pill">
                                                        <Zap size={10} />
                                                        <span>{safeOtaUpdates.length} OTA</span>
                                                    </span>
                                                )}
                                            </div>

                                            <h3 className="mvh-version-title">{item.title}</h3>
                                        </div>

                                        <div className="mvh-header-right" onClick={(e) => e.stopPropagation()}>
                                            <div className="mvh-version-meta-tags">
                                                <span className="mvh-meta-tag date" title="Derleme Tarihi">
                                                    <Calendar size={12} />
                                                    <span>{item.releaseDate}</span>
                                                </span>
                                                <span
                                                    className="mvh-meta-tag commit"
                                                    title="Commit kodunu kopyala"
                                                    onClick={() => handleCopyCommit(item.commitHash, item.version)}
                                                >
                                                    <GitCommit size={12} />
                                                    <code>#{item.commitHash}</code>
                                                    {copiedVersion === item.version ? (
                                                        <Check size={11} className="mvh-copy-state success" />
                                                    ) : (
                                                        <Copy size={11} className="mvh-copy-state" />
                                                    )}
                                                </span>
                                                <span className="mvh-meta-tag apk" title="Paket Boyutu">
                                                    <Package size={12} />
                                                    <span>{item.apkSize}</span>
                                                </span>
                                            </div>

                                            <button
                                                type="button"
                                                className="mvh-btn-toggle-expand"
                                                onClick={() => toggleExpand(item.version)}
                                                title={isExpanded ? 'Detayları Daralt' : 'Detayları Göster'}
                                                aria-label={isExpanded ? 'Detayları Daralt' : 'Detayları Göster'}
                                            >
                                                {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                            </button>
                                        </div>
                                    </div>

                                    {/* Summary Line */}
                                    <p className="mvh-version-summary">{item.summary}</p>

                                    {/* Highlights Row */}
                                    {safeHighlights.length > 0 && (
                                        <div className="mvh-version-highlights-chips">
                                            {safeHighlights.map((h, hIdx) => (
                                                <span key={hIdx} className="mvh-highlight-chip">
                                                    <CheckCircle2 size={11} className="mvh-chip-check" />
                                                    <span>{h}</span>
                                                </span>
                                            ))}
                                        </div>
                                    )}

                                    {/* Expanded Step-by-Step Details */}
                                    {isExpanded && (
                                        <div className="mvh-version-expanded-body">
                                            {/* Detailed Changes List */}
                                            <div className="changes-section">
                                                <h4 className="mvh-changes-section-title">
                                                    <Zap size={14} />
                                                    <span>Adım Adım Yapılan Değişiklikler ({safeChanges.length})</span>
                                                </h4>
                                                <ul className="mvh-changes-list">
                                                    {safeChanges.map((c, cIdx) => {
                                                        const badgeMeta = getChangeBadgeMeta(c?.type);
                                                        return (
                                                            <li key={cIdx} className={`mvh-change-item type-${badgeMeta.className}`}>
                                                                <span className={`mvh-change-type-badge ${badgeMeta.className}`}>
                                                                    {badgeMeta.label}
                                                                </span>
                                                                <span className="mvh-change-text">{getChangeText(c)}</span>
                                                            </li>
                                                        );
                                                    })}
                                                </ul>
                                            </div>

                                            {/* Live OTA Sub-Updates (if present) */}
                                            {safeOtaUpdates.length > 0 && (
                                                <div className="mvh-ota-section">
                                                    <h4 className="mvh-changes-section-title">
                                                        <Sparkles size={14} />
                                                        <span>Canlı OTA Güncellemeleri ({safeOtaUpdates.length})</span>
                                                    </h4>
                                                    <ul className="mvh-ota-list">
                                                        {safeOtaUpdates.map((ota, oIdx) => (
                                                            <li key={oIdx} className="mvh-ota-item">
                                                                <span className="mvh-ota-version-tag">{ota.version}</span>
                                                                {ota.commit && <code className="mvh-ota-commit">#{ota.commit}</code>}
                                                                <span className="mvh-ota-summary">{ota.summary}</span>
                                                                {ota.date && <span className="mvh-ota-date">{ota.date}</span>}
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            )}

                                            {/* Technical Specs Footer Strip */}
                                            <div className="mvh-tech-specs-strip">
                                                <div className="mvh-spec-item">
                                                    <span className="mvh-spec-label">Hedef Android SDK:</span>
                                                    <code className="mvh-spec-val">{item.targetSdk}</code>
                                                </div>
                                                <div className="mvh-spec-item">
                                                    <span className="mvh-spec-label">Mimari:</span>
                                                    <code className="mvh-spec-val">{item.architecture}</code>
                                                </div>
                                                <div className="mvh-spec-item">
                                                    <span className="mvh-spec-label">Versiyon Kodu:</span>
                                                    <code className="mvh-spec-val">{item.versionCode}</code>
                                                </div>
                                                <div className="mvh-spec-item affected-files">
                                                    <span className="mvh-spec-label">Kritik Dosyalar:</span>
                                                    <div className="mvh-files-pill-row">
                                                        {safeAffectedFiles.length > 0 ? (
                                                            safeAffectedFiles.map((f, fIdx) => (
                                                                <span key={fIdx} className="mvh-file-pill" title={f}>
                                                                    <FileCode size={11} />
                                                                    <span>{String(f).split('/').pop()}</span>
                                                                </span>
                                                            ))
                                                        ) : (
                                                            <span className="mvh-file-pill">
                                                                <FileCode size={11} />
                                                                <span>{item.filesModified ? `${item.filesModified} dosya güncellendi` : 'Çekirdek paket'}</span>
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* 4. EXPORT & SHARE MODAL */}
            {showExportModal && (
                <div className="mvh-modal-overlay" onClick={() => setShowExportModal(false)}>
                    <div className="mvh-modal-card" onClick={(e) => e.stopPropagation()}>
                        <div className="mvh-modal-header">
                            <div className="mvh-modal-title-left">
                                <Share2 size={20} className="mvh-modal-icon" />
                                <h3>Sürüm Notlarını Dışa Aktar</h3>
                            </div>
                            <button
                                type="button"
                                className="mvh-modal-close-btn"
                                onClick={() => setShowExportModal(false)}
                            >
                                ✕
                            </button>
                        </div>

                        <div className="mvh-modal-tabs">
                            <button
                                type="button"
                                className={`mvh-modal-tab ${exportFormat === 'markdown' ? 'active' : ''}`}
                                onClick={() => setExportFormat('markdown')}
                            >
                                Markdown (GitHub Releases)
                            </button>
                            <button
                                type="button"
                                className={`mvh-modal-tab ${exportFormat === 'json' ? 'active' : ''}`}
                                onClick={() => setExportFormat('json')}
                            >
                                JSON Formatı
                            </button>
                        </div>

                        <div className="mvh-modal-code-area">
                            <textarea
                                readOnly
                                value={exportContent}
                                className="mvh-export-textarea"
                                rows={14}
                            />
                        </div>

                        <div className="mvh-modal-footer">
                            <button
                                type="button"
                                className="mvh-btn-primary"
                                onClick={handleCopyExport}
                            >
                                {exportCopied ? (
                                    <>
                                        <Check size={16} />
                                        <span>Panoya Kopyalandı!</span>
                                    </>
                                ) : (
                                    <>
                                        <Copy size={16} />
                                        <span>Metni Kopyala</span>
                                    </>
                                )}
                            </button>
                            <button
                                type="button"
                                className="mvh-btn-secondary"
                                onClick={() => setShowExportModal(false)}
                            >
                                Kapat
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default MobileVersionHistory;
