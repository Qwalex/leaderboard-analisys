"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/", label: "Лидеры" },
  { href: "/live", label: "Live" },
  { href: "/system", label: "Система" },
];

export function Nav() {
  const pathname = usePathname();
  return (
    <aside className="nav">
      <Link href="/" className="brand">
        <span className="brand-mark">П</span>
        <span>
          <strong>Поле</strong>
          <small>лидеры Polymarket</small>
        </span>
      </Link>
      <nav>
        {links.map((link) => {
          const active = link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
          return (
            <Link key={link.href} href={link.href} className={active ? "nav-link active" : "nav-link"}>
              {link.label}
            </Link>
          );
        })}
      </nav>
      <p className="nav-note">Один замороженный лидер с покупками уходит в бумажный счёт. Живые ордера отсюда не ставятся.</p>
    </aside>
  );
}
