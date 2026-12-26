import type { Metadata } from "next";
import { Big_Shoulders, Onest } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { Header } from "@/components/Header";
import { SmoothScroll } from "@/components/SmoothScroll";

// Signage. Drawn for the City of Chicago, where the trading pits were.
const shoulders = Big_Shoulders({
  variable: "--font-shoulders",
  subsets: ["latin"],
  axes: ["opsz"],
  display: "swap",
});

// Reading and tables. Ships real tabular figures (tnum), so prices never jitter.
const onest = Onest({
  variable: "--font-onest",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Crypto Market Analyzer",
  description:
    "Real-time crypto market terminal: live Coinbase trades through a Kafka and Flink pipeline, with CoinGecko market context.",
};

// Runs before first paint: saved choice (header toggle) wins, else follow the OS,
// and keep following OS changes until the visitor picks a theme.
const THEME_SCRIPT = `(function(){try{var r=document.documentElement,m=matchMedia('(prefers-color-scheme: dark)'),s=localStorage.getItem('theme');r.dataset.theme=s==='light'||s==='dark'?s:(m.matches?'dark':'light');m.addEventListener('change',function(e){if(!localStorage.getItem('theme'))r.dataset.theme=e.matches?'dark':'light'})}catch(e){}})()`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: THEME_SCRIPT sets data-theme before React hydrates.
    <html lang="en" className={`${onest.variable} ${shoulders.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <div id="wipe" aria-hidden />
        <SmoothScroll />
        <Providers>
          <Header />
          {children}
        </Providers>
      </body>
    </html>
  );
}
