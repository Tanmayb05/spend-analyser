"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAppData } from "@/components/app-data";
import { QUICK_ADD_KEYS, parseQuickAdd } from "@/lib/quick-add";

/** Opens the add sheet from a `?new=1` link (iOS Shortcuts), then drops those params so a reload doesn't reopen it. */
export function QuickAddLink() {
  const sp = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { categories, openTxnSheet } = useAppData();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    const key = sp.toString();
    if (handled.current === key) return;
    const quick = parseQuickAdd(new URLSearchParams(key), categories);
    if (!quick) return;
    handled.current = key;

    if (quick.mode === "describe") openTxnSheet({ text: quick.text });
    else if (quick.mode === "form") openTxnSheet({ preset: quick.preset });
    else openTxnSheet();

    const rest = new URLSearchParams(key);
    for (const k of QUICK_ADD_KEYS) rest.delete(k);
    const q = rest.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  }, [sp, pathname, router, categories, openTxnSheet]);

  return null;
}
