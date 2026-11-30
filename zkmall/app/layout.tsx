import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import "@fontsource/space-grotesk/400.css";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/600.css";
import "./globals.css";
import { Nav } from "@/components/Nav";
import { Footer } from "@/components/Footer";
import { PreviewBanner } from "@/components/PreviewNotice";
import { isPreview } from "@/lib/preview";

export const metadata: Metadata = {
  title: "ZKmall — Gas-sponsored, encrypted transaction relay",
  description: "Sign encrypted transaction requests and let ZKmall execute them on Elysium. The relayer pays the gas.",
};
export const viewport: Viewport = { themeColor: "#FFFFFF", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body>
        {isPreview && <PreviewBanner />}
        <Nav />
        <main>{children}</main>
        <Footer />
      </body>
    </html>
  );
}
