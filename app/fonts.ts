import { Inter, Outfit } from "next/font/google";

/** Text in Inter and headings in Outfit. Other alphabets and signs, such as the rupee's, load only when a page uses them. */
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const outfit = Outfit({ subsets: ["latin"], variable: "--font-outfit" });

/** For the html element, which app/globals.css reads them from. */
export const FONTS = `${inter.variable} ${outfit.variable}`;
