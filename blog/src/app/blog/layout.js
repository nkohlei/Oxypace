import WarpGridBackground from "./components/WarpGridBackground";

export const metadata = {
  title: "EVENT HORIZON — Popüler Bilim & Astrofizik Arşivi | Oxypace",
  description:
    "Evrenin fizik sınırları, kara delikler, uzay-zaman geometrisi ve ekstrem doğa koşulları üzerine Oxypace bağımsız bilimsel makale arşivi.",
  alternates: {
    canonical: "/blog",
  },
  openGraph: {
    title: "EVENT HORIZON — Popüler Bilim & Astrofizik Arşivi | Oxypace",
    description:
      "Evrenin fizik sınırları, kara delikler ve ekstrem doğa koşulları üzerine bağımsız bilimsel arşiv.",
    url: "https://oxypace.com.tr/blog",
    siteName: "Oxypace — EVENT HORIZON",
    images: [
      {
        url: "https://oxypace.com.tr/og-cover.png?v=3",
        width: 1200,
        height: 630,
        alt: "EVENT HORIZON — Oxypace Bilim Arşivi",
      },
    ],
    locale: "tr_TR",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "EVENT HORIZON — Popüler Bilim & Astrofizik Arşivi | Oxypace",
    description:
      "Evrenin fizik sınırları, kara delikler ve ekstrem doğa koşulları üzerine bağımsız bilimsel arşiv.",
    images: ["https://oxypace.com.tr/og-cover.png?v=3"],
  },
};

export default function BlogSubLayout({ children }) {
  return (
    <>
      <WarpGridBackground />
      {children}
    </>
  );
}

