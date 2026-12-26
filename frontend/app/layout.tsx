import type { Metadata, Viewport } from "next";
import { Host_Grotesk } from "next/font/google";
import { Travel } from "@/components/Travel";
import "./globals.css";

const grotesk = Host_Grotesk({ subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "Crypto Market Analyzer", template: "%s | Crypto Market Analyzer" },
  description: "Eight cryptocurrencies, measured live from every trade on Coinbase through a Kafka and Flink pipeline, and explained in plain words.",
};
export const viewport: Viewport = { themeColor: "#08090b", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={grotesk.className}>
        <Travel>{children}</Travel>
      </body>
    </html>
  );
}
