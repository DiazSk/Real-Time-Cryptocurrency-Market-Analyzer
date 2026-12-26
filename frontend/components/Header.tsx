"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";

/** Flip <html data-theme> and remember it; the icon swaps via the dark: variant, so no React state. */
function toggleTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch {
    // private mode: the toggle still works for this page view
  }
}

const NAV = [
  { href: "/", label: "The pit", match: (p: string) => p === "/" },
  { href: "/#terminal", label: "Terminal", match: () => false },
  { href: "/coins", label: "Markets", match: (p: string) => p.startsWith("/coins") },
];

/**
 * Two corners of the page and nothing between them. It wears the ground colour, which is also
 * where Safari takes its top bar's colour from, and steps aside while a new jacket opens.
 */
export function Header() {
  const pathname = usePathname() ?? "/";

  return (
    <header
      id="site-header"
      className="on-ground sticky top-0 z-30 h-14 bg-ground text-on-ground [[data-wiping]_&]:bg-transparent"
    >
      <div className="flex h-full items-center justify-between gap-4 px-[var(--gutter)]">
        <Link href="/" className="font-display text-[17px] leading-none font-extrabold whitespace-nowrap sm:text-2xl">
          Crypto Market Analyzer
        </Link>

        <nav aria-label="Primary" className="flex items-center text-sm font-medium sm:gap-3 sm:text-[15px]">
          {NAV.map(({ href, label, match }) => {
            const active = match(pathname);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-11 items-center px-1.5 decoration-2 sm:px-2 underline-offset-[6px] hover:underline aria-[current]:underline",
                  href === "/" && "hidden sm:flex",
                )}
              >
                {label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Turn the hall lights on or off"
            title="Hall lights"
            className="-mr-3 flex size-11 items-center justify-center"
          >
            <Moon aria-hidden className="size-5 dark:hidden" strokeWidth={2} />
            <Sun aria-hidden className="hidden size-5 dark:block" strokeWidth={2} />
          </button>
        </nav>
      </div>
    </header>
  );
}

export default Header;
