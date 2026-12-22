import type { Metadata } from "next";
import localFont from "next/font/local";
import AuthProvider from "@/components/AuthProvider";
import ThemeProvider from "@/components/ThemeProvider";
import "./globals.css";

// Las fuentes se sirven desde el propio proyecto (paquetes @fontsource) en vez
// de descargarse de Google Fonts al compilar: una respuesta rara de Google
// tumbaba el build completo en Vercel.
const sourceSerif = localFont({
  src: [
    { path: "../../node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  variable: "--font-serif",
});

const plexSans = localFont({
  src: [
    { path: "../../node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  display: "swap",
  variable: "--font-sans",
});

const plexMono = localFont({
  src: [
    { path: "../../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2", weight: "500", style: "normal" },
  ],
  display: "swap",
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: {
    default: "VE Dólar — Monitoreo de Arbitraje USDT/VES en Venezuela",
    template: "%s | VE Dólar",
  },
  description:
    "Monitorea la tasa de cambio BCV y paralela USDT/VES en Venezuela en tiempo real. Recibe señales de trading, asesoría con IA y alertas Telegram para arbitraje.",
  keywords: [
    "dólar paralelo Venezuela",
    "USDT VES",
    "tasa de cambio",
    "arbitraje",
    "Binance P2P",
    "BCV",
    "criptomonedas Venezuela",
  ],
  authors: [{ name: "VE Dólar" }],
  creator: "VE Dólar",
  publisher: "VE Dólar",
  metadataBase: new URL("https://vedolar.vercel.app"),
  openGraph: {
    type: "website",
    locale: "es_VE",
    url: "https://vedolar.vercel.app",
    siteName: "VE Dólar",
    title: "VE Dólar — Monitoreo de Arbitraje USDT/VES en Venezuela",
    description:
      "Monitorea la tasa de cambio del dólar paralelo en Venezuela en tiempo real. Señales de trading, IA y alertas Telegram.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "VE Dólar — Monitoreo de Arbitraje USDT/VES",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "VE Dólar — Monitoreo de Arbitraje USDT/VES",
    description:
      "Monitorea la tasa de cambio del dólar paralelo en Venezuela en tiempo real con asesoría IA.",
    images: ["/og-image.png"],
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

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" className={`${sourceSerif.variable} ${plexSans.variable} ${plexMono.variable}`}>
      <body>
        <ThemeProvider>
          <AuthProvider>{children}</AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
