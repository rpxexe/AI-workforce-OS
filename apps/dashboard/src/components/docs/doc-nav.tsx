"use client";

import { cn } from "cn";
import { useEffect, useState } from "react";

/** The page's sections beside the content (wide screens), marking the one being read. */
export function DocNav({ items }: { items: { id: string; title: string }[] }) {
  const [active, setActive] = useState(items[0]?.id);
  useEffect(() => {
    const seen = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-96px 0px -60% 0px" },
    );
    for (const { id } of items) {
      const el = document.getElementById(id);
      if (el) seen.observe(el);
    }
    return () => seen.disconnect();
  }, [items]);

  return (
    <nav aria-label="On this page" className="hidden lg:sticky lg:top-28 lg:block lg:self-start">
      <p className="mb-3 px-3 text-xs font-medium text-muted-foreground">On this page</p>
      <ul className="flex flex-col border-l text-sm">
        {items.map((item) => (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              aria-current={active === item.id ? "location" : undefined}
              className={cn(
                "-ml-px block border-l-2 border-transparent px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground",
                active === item.id && "border-primary font-medium text-foreground",
              )}
            >
              {item.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
