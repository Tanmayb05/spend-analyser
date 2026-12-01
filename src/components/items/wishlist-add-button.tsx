"use client";
import { useState } from "react";
import { Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { WishlistForm, type WishPreset } from "./wishlist-form";

/** "Add to wishlist" from an item's history card: the form opens filled in from the last purchase, for review. */
export function WishlistAddButton({ preset }: { preset: WishPreset }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Heart size={16} /> Wishlist
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Add to wishlist" bare>
        {open ? <WishlistForm preset={preset} onDone={() => setOpen(false)} /> : null}
      </Sheet>
    </>
  );
}
