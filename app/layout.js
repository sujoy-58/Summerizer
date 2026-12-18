import "./globals.css";
import { Figtree, Newsreader } from "next/font/google";

const ui = Figtree({ subsets: ["latin"], variable: "--font-ui", display: "swap" });
const serif = Newsreader({
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
  style: ["normal", "italic"],
});

export const metadata = {
  title: "Tubenotes - notes from any YouTube video",
  description: "Paste a YouTube link, get a summary as a text file, then ask questions about the video and its background.",
};

export const viewport = { colorScheme: "dark", themeColor: "#0b1016" };

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${ui.variable} ${serif.variable}`}>
      <body>{children}</body>
    </html>
  );
}
