import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TechWatcher",
  description: "Evidence-backed upgrade reports for your codebase",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
