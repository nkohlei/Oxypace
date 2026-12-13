import "./globals.css";


export const metadata = {
  title: "Oxypace — Topluluk Kur, Canlı Odalarda Birlikte Film İzle & Sohbet Et",
  description:
    "Oxypace ile kendi topluluk portalını oluştur, düşük gecikmeli sesli ve görüntülü canlı odalarda arkadaşlarınla 0ms senkronize birlikte film izle, anlık mesajlaş ve EVENT HORIZON bilim arşivini keşfet. Web ve Android'de ücretsiz.",
  keywords: [
    "Oxypace",
    "birlikte film izle",
    "watch party",
    "topluluk kur",
    "portal platformu",
    "sesli sohbet",
    "canlı görüntülü oda",
    "EVENT HORIZON",
    "Oxypace Android APK",
    "sosyal medya platformu",
  ],
  applicationName: "Oxypace",
  authors: [{ name: "Oxypace", url: "https://oxypace.com.tr" }],
  creator: "Oxypace",
  publisher: "Oxypace",
  metadataBase: new URL("https://oxypace.com.tr"),
  alternates: {
    canonical: "/",
  },
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico?v=5", sizes: "any" },
      { url: "/favicon-48x48.png?v=5", sizes: "48x48", type: "image/png" },
      { url: "/favicon-96x96.png?v=5", sizes: "96x96", type: "image/png" },
      { url: "/favicon-144x144.png?v=5", sizes: "144x144", type: "image/png" },
      { url: "/logo192.png?v=5", sizes: "192x192", type: "image/png" },
    ],
    shortcut: ["/favicon.ico?v=5"],
    apple: [
      { url: "/apple-touch-icon.png?v=5", sizes: "180x180", type: "image/png" },
    ],
  },
  openGraph: {
    title: "Oxypace — Topluluk Kur, Canlı Odalarda Birlikte Film İzle & Sohbet Et",
    description:
      "Kendi topluluk portalını oluştur, 0ms senkronize Birlikte Film İzle (Watch Party) ve WebRTC sesli/görüntülü canlı odalarda arkadaşlarınla buluş. Web ve Android'de ücretsiz.",
    url: "https://oxypace.com.tr/",
    siteName: "Oxypace",
    images: [
      {
        url: "https://oxypace.com.tr/og-cover.png?v=3",
        width: 1200,
        height: 630,
        alt: "Oxypace — Topluluk Kur, Birlikte Film İzle, Canlı Odalar",
      },
      {
        url: "https://oxypace.com.tr/oxypace-logo-512.png",
        width: 512,
        height: 512,
        alt: "Oxypace Logo",
      },
    ],
    locale: "tr_TR",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    site: "@oxypace",
    creator: "@oxypace",
    title: "Oxypace — Topluluk Kur, Canlı Odalarda Birlikte Film İzle & Sohbet Et",
    description:
      "Kendi topluluk portalını oluştur, 0ms senkronize Birlikte Film İzle ve düşük gecikmeli sesli/görüntülü canlı odalarda arkadaşlarınla buluş.",
    images: ["https://oxypace.com.tr/og-cover.png?v=3"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

export default function RootLayout({ children }) {
  return (
    <html
      lang="tr"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var t = localStorage.getItem('token');
                  var isAuth = t && t !== 'null' && t !== 'undefined' && t !== 'false' && typeof t === 'string' && t.trim().length > 10;
                  var p = window.location.pathname;
                  var isHome = p === '/' || p === '' || p === '/index.html';

                  if (isAuth) {
                    try {
                      document.cookie = "token=" + encodeURIComponent(t) + "; path=/; max-age=31536000; SameSite=Lax";
                    } catch (_) {}

                    if (isHome) {
                      // Home sayfası 1 milisaniye bile ekranda görünmesin diye HTML'i anında gizle
                      if (document.documentElement) {
                        document.documentElement.style.display = 'none';
                      }
                      var target = '/messages';
                      var topPortal = localStorage.getItem('oxypace_top_portal');
                      if (topPortal) {
                        try {
                          var parsed = JSON.parse(topPortal);
                          if (parsed && parsed.id) target = '/portal/' + parsed.id;
                        } catch (_) {}
                      }
                      window.location.replace(target);
                      return;
                    }
                  }

                  var th = localStorage.getItem('theme') || localStorage.getItem('theme_mode');
                  if (th === 'dark' || (!th && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
                    document.documentElement.classList.add('dark');
                    document.documentElement.setAttribute('data-theme', 'dark');
                  } else {
                    document.documentElement.classList.remove('dark');
                    document.documentElement.setAttribute('data-theme', 'light');
                  }
                } catch (_) {}
              })();
            `,
          }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@300;400;500;600;700&family=Geist:wght@300;400;500;600;700;800&family=Outfit:wght@300;400;500;600;700;800;900&family=Space+Grotesk:wght@400;500;600;700&family=Syne:wght@700;800&display=swap"
          rel="stylesheet"
        />
        <link rel="icon" href="/favicon.ico?v=5" sizes="any" />
        <link rel="shortcut icon" href="/favicon.ico?v=5" />
        <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png?v=5" />
        <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png?v=5" />
        <link rel="icon" type="image/png" sizes="144x144" href="/favicon-144x144.png?v=5" />
        <link rel="icon" type="image/png" sizes="192x192" href="/logo192.png?v=5" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=5" />
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#000000" />
        <meta name="google-site-verification" content="rwtbjVtSL--DZHB5gQfbwyj-x2CV8m6sBTakYbn78uc" />
        {/* Google Structured Data / Rich Results: Brand Logo, Sitelinks, SearchBox, App & FAQ */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "WebSite",
                  "@id": "https://oxypace.com.tr/#website",
                  "url": "https://oxypace.com.tr/",
                  "name": "Oxypace",
                  "alternateName": ["Oxypace Platformu", "Oxypace Portal", "Oxypace Watch Party"],
                  "description": "Kendi topluluk portalını oluştur, canlı sesli ve görüntülü odalarda 0ms senkronize birlikte film izle ve anlık sohbet et.",
                  "publisher": {
                    "@id": "https://oxypace.com.tr/#organization"
                  },
                  "potentialAction": {
                    "@type": "SearchAction",
                    "target": {
                      "@type": "EntryPoint",
                      "urlTemplate": "https://oxypace.com.tr/search?q={search_term_string}"
                    },
                    "query-input": "required name=search_term_string"
                  },
                  "inLanguage": "tr-TR"
                },
                {
                  "@type": "Organization",
                  "@id": "https://oxypace.com.tr/#organization",
                  "name": "Oxypace",
                  "legalName": "Oxypace",
                  "url": "https://oxypace.com.tr/",
                  "description": "Yeni nesil topluluk portalları, 0ms senkronize Birlikte Film İzle (Watch Party) odaları, düşük gecikmeli WebRTC ses/görüntü iletişimi ve EVENT HORIZON popüler bilim arşivi platformu.",
                  "foundingDate": "2024",
                  "logo": {
                    "@type": "ImageObject",
                    "@id": "https://oxypace.com.tr/#logo",
                    "url": "https://oxypace.com.tr/oxypace-logo-512.png",
                    "contentUrl": "https://oxypace.com.tr/oxypace-logo-512.png",
                    "width": 512,
                    "height": 512,
                    "caption": "Oxypace Resmi Logosu"
                  },
                  "image": [
                    "https://oxypace.com.tr/oxypace-logo-512.png",
                    "https://oxypace.com.tr/og-cover.png?v=3"
                  ],
                  "sameAs": [
                    "https://x.com/oxypace",
                    "https://instagram.com/oxypace",
                    "https://github.com/nkohlei/Oxypace"
                  ],
                  "contactPoint": {
                    "@type": "ContactPoint",
                    "contactType": "customer support",
                    "email": "support@oxypace.com.tr",
                    "url": "https://oxypace.com.tr/contact",
                    "availableLanguage": ["Turkish", "English"]
                  }
                },
                {
                  "@type": "SoftwareApplication",
                  "@id": "https://oxypace.com.tr/#app",
                  "name": "Oxypace",
                  "operatingSystem": "Web, Android 10+",
                  "applicationCategory": "SocialNetworkingApplication",
                  "softwareVersion": "2.6.9",
                  "url": "https://oxypace.com.tr/",
                  "downloadUrl": "https://api.oxypace.com.tr/downloads/oxypace.apk",
                  "image": "https://oxypace.com.tr/oxypace-logo-512.png",
                  "screenshot": [
                    "https://oxypace.com.tr/onboarding-showcase/slide-3-watch-party.webp",
                    "https://oxypace.com.tr/onboarding-showcase/slide-1-portal.webp",
                    "https://oxypace.com.tr/onboarding-showcase/slide-2-post.webp",
                    "https://oxypace.com.tr/onboarding-showcase/slide-4-globe.webp"
                  ],
                  "description": "Arkadaşlarınla kendi portalını kur, sesli/görüntülü canlı odalarda 0ms senkronize birlikte film izle ve topluluk akışında paylaşım yap.",
                  "featureList": [
                    "0ms P2P Senkronize Birlikte Film İzle (Watch Party)",
                    "Özel Topluluk Portalları, Metin ve Canlı Ses/Görüntü Kanalları",
                    "WebRTC Düşük Gecikmeli Ses, Kamera ve Ekran Paylaşımı",
                    "Anlık Doğrudan Mesajlaşma ve Zengin Medya Paylaşımı",
                    "EVENT HORIZON Popüler Bilim ve Astrofizik Arşivi",
                    "İnteraktif Uzay ve Fizik Simülasyon Araçları"
                  ],
                  "offers": {
                    "@type": "Offer",
                    "price": "0",
                    "priceCurrency": "TRY",
                    "availability": "https://schema.org/InStock"
                  },
                  "publisher": {
                    "@id": "https://oxypace.com.tr/#organization"
                  }
                },
                {
                  "@type": "ItemList",
                  "@id": "https://oxypace.com.tr/#sitelinks",
                  "name": "Oxypace Ana Bölümler",
                  "itemListElement": [
                    {
                      "@type": "SiteNavigationElement",
                      "position": 1,
                      "name": "Giriş Yap",
                      "description": "Oxypace hesabınla giriş yap ve portallarına bağlan.",
                      "url": "https://oxypace.com.tr/login"
                    },
                    {
                      "@type": "SiteNavigationElement",
                      "position": 2,
                      "name": "Hesap Oluştur",
                      "description": "Ücretsiz Oxypace hesabı oluştur ve kendi topluluk portalını kur.",
                      "url": "https://oxypace.com.tr/register"
                    },
                    {
                      "@type": "SiteNavigationElement",
                      "position": 3,
                      "name": "Portalları Keşfet",
                      "description": "Açık topluluk portallarını, kanalları ve kullanıcıları ara.",
                      "url": "https://oxypace.com.tr/search"
                    },
                    {
                      "@type": "SiteNavigationElement",
                      "position": 4,
                      "name": "EVENT HORIZON Bilim Arşivi",
                      "description": "Astrofizik, uzay-zaman geometrisi ve popüler bilim makaleleri.",
                      "url": "https://oxypace.com.tr/blog"
                    },
                    {
                      "@type": "SiteNavigationElement",
                      "position": 5,
                      "name": "Fizik & Uzay Simülatörleri",
                      "description": "Schwarzschild zaman dilatasyonu, Lorentz faktörü, hipoksi ve solucan deliği simülatörleri.",
                      "url": "https://oxypace.com.tr/calculations"
                    },
                    {
                      "@type": "SiteNavigationElement",
                      "position": 6,
                      "name": "İletişim & Künye",
                      "description": "Oxypace destek ve yayıncı iletişim bilgileri.",
                      "url": "https://oxypace.com.tr/contact"
                    }
                  ]
                },
                {
                  "@type": "FAQPage",
                  "@id": "https://oxypace.com.tr/#faq",
                  "mainEntity": [
                    {
                      "@type": "Question",
                      "name": "Oxypace nedir?",
                      "acceptedAnswer": {
                        "@type": "Answer",
                        "text": "Oxypace; kullanıcıların kendi topluluk portallarını kurabildiği, WebRTC tabanlı sesli ve görüntülü canlı odalarda arkadaşlarıyla 0ms senkronize birlikte film izleyebildiği, anlık mesajlaşabildiği ve EVENT HORIZON bilim arşivini keşfedebildiği yeni nesil bir topluluk platformudur."
                      }
                    },
                    {
                      "@type": "Question",
                      "name": "Oxypace'te arkadaşlarla birlikte film nasıl izlenir?",
                      "acceptedAnswer": {
                        "@type": "Answer",
                        "text": "Herhangi bir portal içindeki sesli veya görüntülü canlı odaya katılıp Birlikte İzle (Watch Party) oynatıcısını açarak video bağlantısını paylaşabilirsiniz. Oynatma, durdurma ve ileri sarma işlemleri tüm katılımcılarda milisaniyelik senkronizasyonla eşitlenir."
                      }
                    },
                    {
                      "@type": "Question",
                      "name": "Oxypace ücretsiz mi ve Android uygulaması var mı?",
                      "acceptedAnswer": {
                        "@type": "Answer",
                        "text": "Evet, Oxypace tamamen ücretsizdir. Web tarayıcısından doğrudan kullanabilir veya resmi Android APK uygulamasını oxypace.com.tr üzerinden indirerek canlı bildirimler, arka plan sesli odalar ve akıcı mobil deneyimle kullanabilirsiniz."
                      }
                    },
                    {
                      "@type": "Question",
                      "name": "EVENT HORIZON nedir?",
                      "acceptedAnswer": {
                        "@type": "Answer",
                        "text": "EVENT HORIZON, Oxypace ekosistemine bağlı bağımsız popüler bilim ve astrofizik portalıdır. Kara delikler, zaman dilatasyonu, kuantum tünelleme ve ekstrem doğa fiziği üzerine makaleler ve interaktif simülatörler sunar."
                      }
                    }
                  ]
                }
              ]
            })
          }}
        />
        <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-4028999820111107" crossorigin="anonymous" />
        <script async type="application/javascript" src="https://news.google.com/swg/js/v1/swg-basic.js" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var lastShown = localStorage.getItem('swg_last_shown_time');
                var now = Date.now();
                var ONE_DAY_MS = 24 * 60 * 60 * 1000; // 24 saat

                if (!lastShown || (now - parseInt(lastShown, 10)) > ONE_DAY_MS) {
                  (self.SWG_BASIC = self.SWG_BASIC || []).push( function(basicSubscriptions) {
                    basicSubscriptions.init({
                      type: "NewsArticle",
                      isPartOfType: ["Product"],
                      isPartOfProductId: "CAowz_nMDA:openaccess",
                      clientOptions: { theme: "light", lang: "tr" },
                    });
                    localStorage.setItem('swg_last_shown_time', now.toString());
                  });
                }
              } catch (_) {}
            `,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col transition-colors duration-300 font-[family-name:var(--font-outfit)]">
        {children}
      </body>

    </html>
  );
}
