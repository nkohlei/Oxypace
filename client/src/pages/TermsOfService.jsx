import React from 'react';
import { Helmet } from 'react-helmet-async';
import { FileText, Mail } from 'lucide-react';
import Navbar from '../components/Navbar';
import InfoPage from '../components/InfoPage';

const TermsOfService = () => {
    const effectiveDate = '2 Aralık 2026';

    return (
        <div className="app-wrapper">
            <Helmet>
                <title>Kullanım Koşulları | Oxypace</title>
                <meta
                    name="description"
                    content="Oxypace Kullanım Koşulları. Web, Android ve masaüstü platform kullanım kuralları, portal moderasyonu, kullanıcı sorumlulukları ve yasal şartlar."
                />
            </Helmet>

            <Navbar />

            <InfoPage title="Kullanım Koşulları">
                <div className="legal-body">
                    <div className="legal-meta-bar">
                        <span className="legal-badge">
                            <FileText size={13} />
                            Platform Kuralları
                        </span>
                        <span className="legal-updated">Son Güncelleme: {effectiveDate}</span>
                    </div>

                    <p className="legal-intro">
                        Oxypace web sitesini (<strong>oxypace.com.tr</strong>), Android uygulamasını ve masaüstü
                        istemcisini kullanarak aşağıda belirtilen Kullanım Koşulları&apos;nı kabul etmiş sayılırsınız.
                        Koşulları kabul etmiyorsanız platformu kullanmayı sonlandırmanız gerekir.
                    </p>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">01</span>
                            <h2>Üyelik ve Hesap Güvenliği</h2>
                        </div>
                        <ul className="legal-list">
                            <li>
                                <strong>Yaş ve Ehliyet:</strong> Oxypace hesabı oluşturmak için en az 13 yaşında
                                olmanız (veya bulunduğunuz ülkedeki dijital rıza yaşını karşılamanız) gerekir.
                            </li>
                            <li>
                                <strong>Hesap Sorumluluğu:</strong> Giriş bilgilerinizin gizliliğinden ve hesabınız
                                üzerinden gerçekleştirilen tüm işlemlerden siz sorumlusunuz.
                            </li>
                            <li>
                                <strong>Doğru Bilgi ve Tekillik:</strong> Başkalarının kimliğine bürünmek, spam veya
                                kısıtlamaları aşmak amacıyla sahte/çoklu hesap açmak yasaktır.
                            </li>
                        </ul>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">02</span>
                            <h2>Topluluk, Portal ve Kullanım Kuralları</h2>
                        </div>
                        <p>Oxypace üzerinde güvenli bir iletişim ortamı sağlamak amacıyla aşağıdaki eylemler yasaktır:</p>
                        <ul className="legal-list">
                            <li>
                                <strong>Yasa Dışı ve Zararlı İçerik:</strong> Mevzuata aykırı, şiddeti teşvik eden,
                                taciz, tehdit, nefret söylemi veya kişilik haklarına saldırı içeren paylaşımlar.
                            </li>
                            <li>
                                <strong>Özel Hayatın İhlali:</strong> Başkalarının kişisel bilgilerini, özel
                                yazışmalarını veya görsellerini rızaları olmadan paylaşmak.
                            </li>
                            <li>
                                <strong>Telif ve Fikri Mülkiyet:</strong> Hak sahibi olmadığınız veya izniniz
                                bulunmayan içerikleri ihlal oluşturacak şekilde dağıtmak.
                            </li>
                            <li>
                                <strong>Sistem Güvenliği ve Otomasyon:</strong> Sunuculara yetkisiz erişim denemesi,
                                DDoS, zararlı yazılım yayımı, izinsiz veri kazıma (scraping) veya API kötüye kullanımı.
                            </li>
                        </ul>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">03</span>
                            <h2>Portallar, Canlı Odalar ve Moderasyon</h2>
                        </div>
                        <ul className="legal-list">
                            <li>
                                <strong>Portal Yönetimi:</strong> Portal sahipleri ve yöneticileri, kendi
                                topluluklarına katılım isteklerini onaylama, ek kurallar belirleme ve kural ihlali
                                yapan üyeleri portaldan uzaklaştırma yetkisine sahiptir.
                            </li>
                            <li>
                                <strong>Canlı Ses/Görüntü ve Watch Party:</strong> Sesli/görüntülü odalarda ve ortak
                                izleme oturumlarında paylaşılan ses, görüntü ve bağlantılardan ilgili katılımcı
                                bizzat sorumludur.
                            </li>
                            <li>
                                <strong>Platform Müdahalesi:</strong> Oxypace, bu koşulları ihlal eden gönderileri,
                                mesajları veya portalları önceden bildirim yapmaksızın kaldırma, uyarma veya erişimi
                                kısıtlama hakkını saklı tutar.
                            </li>
                        </ul>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">04</span>
                            <h2>İçerik Hakları ve Fikri Mülkiyet</h2>
                        </div>
                        <ul className="legal-list">
                            <li>
                                <strong>Kullanıcı İçeriği:</strong> Paylaştığınız metin, fotoğraf, video ve diğer
                                içeriklerin mülkiyeti size aittir. Paylaşım yaparak bu içeriklerin platform içinde
                                depolanması, boyutlandırılması ve ilgili kullanıcılara gösterilmesi için Oxypace&apos;e
                                gerekli teknik kullanım iznini vermiş olursunuz.
                            </li>
                            <li>
                                <strong>Platform Varlıkları:</strong> Oxypace markası, logosu, arayüz tasarımı ve
                                yazılım altyapısına ilişkin tüm haklar Oxypace&apos;e aittir.
                            </li>
                        </ul>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">05</span>
                            <h2>Mobil Uygulama ve Güncellemeler</h2>
                        </div>
                        <p>
                            Oxypace, hizmet kalitesini ve güvenliğini korumak amacıyla özelliklerde değişiklik yapabilir,
                            Android uygulaması için canlı (OTA) veya yeni sürüm güncellemeleri yayınlayabilir ve güvenlik
                            gerektiren durumlarda güncel sürüm kullanımını zorunlu tutabilir.
                        </p>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">06</span>
                            <h2>Sorumluluk Sınırı ve Hesap Sonlandırma</h2>
                        </div>
                        <p>
                            Platform &ldquo;olduğu gibi&rdquo; sunulur; kesintisiz veya tamamen hatasız çalışma garantisi
                            verilmez. Koşulların ciddi veya tekrarlı ihlali halinde hesabınız geçici olarak askıya
                            alınabilir ya da kalıcı olarak kapatılabilir. Dilediğiniz zaman Ayarlar üzerinden hesabınızı
                            silebilirsiniz.
                        </p>
                    </section>

                    <section className="legal-section">
                        <div className="legal-section-header">
                            <span className="legal-section-num">07</span>
                            <h2>Koşullarda Değişiklik ve İletişim</h2>
                        </div>
                        <p>
                            Bu Kullanım Koşulları güncel teknik ve yasal gereksinimlere göre zaman zaman revize
                            edilebilir. Güncel metin bu sayfada yayınlandığı tarihten itibaren geçerlidir. Sorularınız
                            veya bildirimleriniz için bizimle iletişime geçebilirsiniz:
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

export default TermsOfService;
