"use client";
import { useTransition } from "react";
import { toast } from "sonner";
import { ListPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addGroceryItem } from "@/app/(app)/items/grocery-actions";

/** "Add to grocery list" from an item's history card. Price and store come from that history. */
export function GroceryAddButton({ name }: { name: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await addGroceryItem({ name });
          if (r.ok) toast.success(r.message ?? "Added");
          else toast.error(r.error);
        })
      }
    >
      <ListPlus size={16} /> Add to list
    </Button>
  );
}
