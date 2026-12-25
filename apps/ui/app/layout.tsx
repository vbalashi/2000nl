import { commercialPolicyEnabled } from "@/lib/billing/commercialAccess";
import { CommercialPolicyProvider } from "@/lib/accessPolicyClient";
import { ManagedTerms } from "@/components/legal/ManagedTerms";
import { managedTermsEnabled } from "@/lib/legal/managedTerms";
import {getRequestInterfaceSnapshot,interfaceSnapshotScript} from "@/lib/i18n/serverSnapshot";
import {InterfaceCatalogBoundary} from "@/components/system/InterfaceCatalogBoundary";
import "../styles/globals.css";
import "../styles/maintenance-screen.css";
import { MaintenanceBoundary } from "@/components/maintenance/MaintenanceBoundary";
import { InterfaceLanguageEffect } from "@/components/system/InterfaceLanguageEffect";
import { startupAppearanceBootstrap } from "@/lib/preferences/startupAppearance";
import type { CSSProperties, ReactNode } from "react";
import { unstable_noStore as noStore } from "next/cache";
import { readArticlePairSpacing } from "@/lib/runtime/articlePairSpacing";
import { publicConfigScript, publicRuntimeConfig } from "@/lib/runtime/serverPublicConfig";
import type { Viewport } from "next";
import { Inter, Newsreader } from "next/font/google";
import { SystemThemeEffect } from "@/components/theme/SystemThemeEffect";
import { InputModality } from "@/components/system/InputModality";
import { OfflineBanner } from "@/components/system/OfflineBanner";
import { DiagnosticReportOutboxBootstrap } from "@/components/feedback/DiagnosticReportOutboxBootstrap";

const senseSans = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
  display: "swap",
});

const senseSerif = Newsreader({
  subsets: ["latin"],
  variable: "--font-newsreader",
  style: ["normal", "italic"],
  display: "swap",
  adjustFontFallback: false,
});

export async function generateMetadata() { return {
  ...(await getRequestInterfaceSnapshot()).catalogs.en.features.appMetadata,
  manifest: "/api/interface-manifest",
  icons: { icon: "/icons/favicon-v3.ico" }
}; }

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  maximumScale: 1,
  userScalable: false,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Environment-specific configuration belongs to this response, never a cached build.
  const portable = process.env.NEXT_PUBLIC_RUNTIME_CONFIG_REQUIRED === "true";
  noStore();
  const [snapshot, articlePairSpacing, commercialEnabled] = await Promise.all([
    getRequestInterfaceSnapshot(),
    readArticlePairSpacing(),
    commercialPolicyEnabled(),
  ]);
  const articlePairSpacingStyle: CSSProperties & Record<`--${string}`, number> = {
    "--article-pair-spacing-balanced": articlePairSpacing.balanced,
    "--article-pair-spacing-airy": articlePairSpacing.airy,
  };
  const runtimeConfig = portable ? publicRuntimeConfig() : null;
  return (
    <html suppressHydrationWarning lang="en" dir="ltr" className={`${senseSans.variable} ${senseSerif.variable}`} style={articlePairSpacingStyle}>
      <head>
        <script dangerouslySetInnerHTML={{__html:interfaceSnapshotScript(snapshot)}} />
        {runtimeConfig && <script dangerouslySetInnerHTML={{ __html: publicConfigScript(runtimeConfig) }} />}
        <script dangerouslySetInnerHTML={{ __html: startupAppearanceBootstrap }} />
        <meta name="theme-color" content="#202124" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="2000nl" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon-v3.png" />
        {/* iOS PWA splash screens (portrait). */}
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-1290x2796-v2.png"
          media="(device-width: 430px) and (device-height: 932px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)"
        />
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-1179x2556-v2.png"
          media="(device-width: 393px) and (device-height: 852px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)"
        />
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-1284x2778-v2.png"
          media="(device-width: 428px) and (device-height: 926px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)"
        />
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-1170x2532-v2.png"
          media="(device-width: 390px) and (device-height: 844px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)"
        />
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-1125x2436-v2.png"
          media="(device-width: 375px) and (device-height: 812px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)"
        />
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-1242x2688-v2.png"
          media="(device-width: 414px) and (device-height: 896px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)"
        />
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-828x1792-v2.png"
          media="(device-width: 414px) and (device-height: 896px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)"
        />
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-2048x2732-v2.png"
          media="(device-width: 1024px) and (device-height: 1366px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)"
        />
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-1668x2388-v2.png"
          media="(device-width: 834px) and (device-height: 1194px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)"
        />
        <link
          rel="apple-touch-startup-image"
          href="/splash/apple-touch-startup-image-1620x2160-v2.png"
          media="(device-width: 810px) and (device-height: 1080px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)"
        />
      </head>
      <body className="min-h-screen bg-background-light text-slate-900 dark:bg-background-dark dark:text-white">
        <InterfaceCatalogBoundary><InterfaceLanguageEffect />
        <InputModality />
        <SystemThemeEffect />
        <OfflineBanner /></InterfaceCatalogBoundary>
        <DiagnosticReportOutboxBootstrap />
        <CommercialPolicyProvider enabled={commercialEnabled}>
          <MaintenanceBoundary><ManagedTerms enabled={managedTermsEnabled()}>{children}</ManagedTerms></MaintenanceBoundary>
        </CommercialPolicyProvider>
      </body>
    </html>
  );
}
