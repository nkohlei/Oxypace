export const metadata = {
  title: "Fizik & Uzay Simülatörleri — Hesaplama Araçları | Oxypace",
  description:
    "Schwarzschild kütleçekimsel zaman dilatasyonu, Lorentz faktörü, atmosferik hipoksi ve Morris-Thorne geçilebilir solucan deliği interaktif 3D fizik simülatörleri.",
  alternates: {
    canonical: "/calculations",
  },
  openGraph: {
    title: "Fizik & Uzay Simülatörleri — Hesaplama Araçları | Oxypace",
    description:
      "Zaman dilatasyonu, özel görelilik, atmosferik hipoksi ve solucan deliği geometrisi için interaktif bilimsel simülatörler.",
    url: "https://oxypace.com.tr/calculations",
    siteName: "Oxypace — EVENT HORIZON",
    images: [
      {
        url: "https://oxypace.com.tr/og-cover.png?v=3",
        width: 1200,
        height: 630,
        alt: "Oxypace Fizik & Uzay Simülatörleri",
      },
    ],
    locale: "tr_TR",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Fizik & Uzay Simülatörleri | Oxypace",
    description:
      "Schwarzschild zaman dilatasyonu, Lorentz faktörü, hipoksi ve solucan deliği interaktif simülatörleri.",
    images: ["https://oxypace.com.tr/og-cover.png?v=3"],
  },
};

export default function CalculationsLayout({ children }) {
  return children;
}
