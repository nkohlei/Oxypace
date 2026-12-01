import React from 'react';
import { Helmet } from 'react-helmet-async';
import { Shield, Mail } from 'lucide-react';
import Navbar from '../components/Navbar';
import InfoPage from '../components/InfoPage';

const PrivacyPolicy = () => {
    const effectiveDate = '2 Aralık 2026';

    return (
        <div className="app-wrapper">
            <Helmet>
                <title>Gizlilik Politikası | Oxypace</title>
                <meta
                    name="description"
                    content="Oxypace Gizlilik Politikası. Web, Android ve masaüstü platformlarında kişisel verilerinizin nasıl işlendiğini, korunduğunu ve KVKK / GDPR haklarınızı öğrenin."
                />
            </Helmet>

            <Navbar />

            <InfoPage title="Gizlilik Politikası">
                <div className="legal-body">
                    <div className="legal-meta-bar">
                        <span className="legal-badge">
                            <Shield size={13} />
                            KVKK &amp; GDPR Uyumlu
                        </span>
                        <span className="legal-updated">Son Güncelleme: {effectiveDate}</span>
                    </div>

                    <p className="legal-intro">
                        Oxypace olarak kullanıcı gizliliğini ve veri güvenliğini temel önceliğimiz kabul ediyoruz. Bu
                        Gizlilik Politikası; web sitemiz (<strong>oxypace.com.tr</strong>), Android uygulamamız ve
                        masaüstü istemcimiz üzerinden sunduğumuz portal, mesajlaşma, canlı ses/görüntü odaları ve
                        medya hizmetleri kapsamında verilerinizin nasıl toplandığını, saklandığını ve korunduğunu açık
                        ve şeffaf biçimde açıklar.
                    </p>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">01</span>
                            <h2>Topladığımız Veriler</h2>
                        </div>
                        <h3>Hesap ve Profil Bilgileri</h3>
                        <ul className="legal-list">
                            <li>
                                <strong>Kimlik ve Giriş Bilgileri:</strong> Kullanıcı adı, görünen ad, e-posta adresi,
                                güvenli şekilde özetlenmiş (hash) parola ve tercih etmeniz halinde Google ile giriş
                                doğrulama bilgileri.
                            </li>
                            <li>
                                <strong>Profil ve Sosyal İçerikler:</strong> Profil ve kapak görselleri, biyografi,
                                rozetler, portallarda paylaştığınız gönderiler, yorumlar, medya ekleri ve doğrudan
                                mesajlar.
                            </li>
                        </ul>
                        <h3>Teknik, Cihaz ve Bildirim Verileri</h3>
                        <ul className="legal-list">
                            <li>
                                <strong>Oturum ve Güvenlik Kayıtları:</strong> IP adresi, cihaz modeli, işletim
                                sistemi, uygulama/OTA sürüm bilgisi ve yetkisiz erişim girişimlerine karşı güvenlik
                                kayıtları.
                            </li>
                            <li>
                                <strong>Anlık Bildirim Belirteçleri:</strong> Mobil ve web bildirimlerini iletebilmek
                                için Firebase Cloud Messaging (FCM) cihaz belirteçleri; kilit ekranında mesaj
                                içeriklerinin gizli tutulması desteklenir.
                            </li>
                        </ul>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">02</span>
                            <h2>Canlı Ses, Görüntü Odaları ve Watch Party</h2>
                        </div>
                        <p>
                            Portallardaki canlı sesli/görüntülü odalar ve ekran paylaşımı <strong>LiveKit WebRTC</strong>{' '}
                            altyapısı üzerinden gerçek zamanlı olarak iletilir. Ses, kamera ve ekran paylaşımı akışları
                            yalnızca ilgili odadaki katılımcılar arasında anlık olarak aktarılır ve Oxypace sunucularında
                            kalıcı olarak kaydedilmez.
                        </p>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">03</span>
                            <h2>Verilerin Kullanım Amaçları</h2>
                        </div>
                        <ul className="legal-list">
                            <li>
                                <strong>Hizmetin İşletilmesi:</strong> Hesap oluşturma, kimlik doğrulama, portal
                                yönetimi, anlık mesajlaşma ve canlı iletişim özelliklerinin sağlanması.
                            </li>
                            <li>
                                <strong>Güvenlik ve Moderasyon:</strong> Hesap güvenliği, spam/kötüye kullanımın
                                önlenmesi, IP engelleme ve topluluk kurallarının uygulanması.
                            </li>
                            <li>
                                <strong>Performans ve Güncellemeler:</strong> Mobil uygulama canlı paket (OTA)
                                güncellemelerinin, hata düzeltmelerinin ve performans iyileştirmelerinin ulaştırılması.
                            </li>
                            <li>
                                <strong>İletişim ve Destek:</strong> Şifre sıfırlama kodları, kritik güvenlik
                                bildirimleri ve destek taleplerinize yanıt verilmesi.
                            </li>
                        </ul>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">04</span>
                            <h2>Altyapı Sağlayıcıları ve Veri Paylaşımı</h2>
                        </div>
                        <p>
                            Kişisel verileriniz hiçbir koşulda üçüncü taraflara satılmaz veya reklam amaçlı
                            kiralanmaz. Veriler yalnızca hizmetin çalışması için zorunlu olan altyapı ortaklarıyla
                            sınırlı olarak işlenir:
                        </p>
                        <ul className="legal-list">
                            <li>
                                <strong>Sunucu ve Barındırma:</strong> Oracle Cloud Infrastructure (API &amp; gerçek
                                zamanlı servisler) ve Netlify (web arayüzü).
                            </li>
                            <li>
                                <strong>Veritabanı ve Medya Depolama:</strong> MongoDB Atlas (uygulama verileri) ve
                                Cloudflare R2 (yüklenen fotoğraf, video ve ek dosyalar).
                            </li>
                            <li>
                                <strong>Gerçek Zamanlı İletişim ve Bildirimler:</strong> LiveKit (ses/görüntü odaları)
                                ve Google Firebase / FCM (cihaz bildirimleri).
                            </li>
                            <li>
                                <strong>Yasal Yükümlülükler:</strong> Yetkili yargı mercileri veya yürürlükteki mevzuat
                                gereği zorunlu tutulan haller.
                            </li>
                        </ul>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">05</span>
                            <h2>Çerezler ve Yerel Depolama</h2>
                        </div>
                        <p>
                            Oturum güvenliği, koyu/açık tema tercihi, performans modu, video oynatma ayarları ve hızlı
                            sayfa yüklemesi için zorunlu çerezler ve tarayıcı/cihaz yerel depolaması (localStorage)
                            kullanılır. Tarayıcı veya cihaz ayarlarınızdan depolama verilerini temizleyebilirsiniz;
                            ancak zorunlu oturum verilerinin silinmesi hesabınızdan çıkış yapılmasına neden olur.
                        </p>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">06</span>
                            <h2>Veri Güvenliği, Saklama ve Haklarınız</h2>
                        </div>
                        <p>
                            Tüm veri iletişimi HTTPS/TLS şifrelemesi ile korunur; parolalar tek yönlü kriptografik
                            özetleme ile saklanır ve yönetici yetkileri rol bazlı erişim kontrolüyle sınırlandırılır.
                            6698 sayılı KVKK ve GDPR kapsamında şu haklara sahipsiniz:
                        </p>
                        <ul className="legal-list">
                            <li>Verilerinizin işlenip işlenmediğini öğrenme ve bilgi talep etme,</li>
                            <li>Eksik veya hatalı profil/hesap bilgilerinin düzeltilmesini isteme,</li>
                            <li>
                                Hesabınızın ve ilişkili kişisel verilerinizin silinmesini (Ayarlar → Tehlikeli Alan
                                veya e-posta yoluyla) talep etme,
                            </li>
                            <li>Veri işleme faaliyetlerine itiraz etme.</li>
                        </ul>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">07</span>
                            <h2>İletişim</h2>
                        </div>
                        <p>
                            Gizlilik politikamız, veri talepleriniz veya güvenlik bildirimleriniz için bizimle doğrudan
                            iletişime geçebilirsiniz:
                        </p>
                        <div className="legal-contact-card">
                            <div className="legal-contact-row">
                                <Mail size={15} />
                                <span>E-posta:</span>
                                <a href="mailto:nqohlei@gmail.com" className="legal-contact-link">
                                    nqohlei@gmail.com
                                </a>
                            </div>
                        </div>
                    </section>

                    <p className="legal-footer-note">
                        &copy; {new Date().getFullYear()} Oxypace. Tüm hakları saklıdır.
                    </p>
                </div>
            </InfoPage>
        </div>
    );
};

export default PrivacyPolicy;
