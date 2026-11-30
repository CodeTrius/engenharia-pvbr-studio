import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ??
    requestHeaders.get("host") ??
    "localhost:3000";
  const protocol =
    requestHeaders.get("x-forwarded-proto") ??
    (host.startsWith("localhost") ? "http" : "https");
  const origin = protocol + "://" + host;
  const description =
    "Projetos, simulações e análises fotovoltaicas com contexto brasileiro.";

  return {
    title: "PVBR Studio — Engenharia solar brasileira",
    description,
    openGraph: {
      title: "PVBR Studio",
      description: "Engenharia solar, no contexto brasileiro.",
      type: "website",
      images: [
        {
          url: origin + "/og.png",
          width: 1730,
          height: 909,
          alt: "PVBR Studio — Engenharia solar, no contexto brasileiro.",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: "PVBR Studio",
      description: "Engenharia solar, no contexto brasileiro.",
      images: [origin + "/og.png"],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
