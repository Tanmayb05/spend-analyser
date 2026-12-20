"use client";

import { useState } from "react";
import { Sheet } from "@/components/ui/sheet";
import { Segmented } from "@/components/ui/segmented";
import { ShortcutHint } from "@/components/ui/kbd";
import { useAppData } from "@/components/app-data";
import { useShortcut } from "@/components/shortcuts/shortcuts-provider";
import { parseEntryMethod, resolveEntryMode, type EntryMethod } from "@/lib/entry-mode";
import type { TxnPreset } from "@/app/(app)/ai/actions";
import { ReceiptFlow } from "@/components/receipts/receipt-flow";
import { DescribeEntry } from "@/components/transactions/entry/describe-entry";
import { EntryForm } from "@/components/transactions/entry/entry-form";

export function TransactionSheet() {
  const app = useAppData();
  const { txnSheet, closeTxnSheet } = app;
  // These belong to one opening of the sheet: each opening is a new txnSheet object, so they reset by themselves.
  const [receipt, setReceipt] = useState<object | null>(null);
  const [switched, setSwitched] = useState<{ sheet: object; method: EntryMethod } | null>(null);
  const [handoff, setHandoff] = useState<{ sheet: object; presets: TxnPreset[] } | null>(null);
  const open = txnSheet.open;
  const editId = txnSheet.open ? txnSheet.id : undefined;
  const preset = txnSheet.open ? txnSheet.preset : undefined;
  const text = txnSheet.open ? txnSheet.text : undefined;
  const close = () => {
    setReceipt(null);
    closeTxnSheet();
  };

  // A quick-add link with text always lands on Describe it, whatever the saved default is.
  const override = switched?.sheet === txnSheet ? switched.method : text ? "ai" : null;
  const mine = handoff?.sheet === txnSheet ? handoff.presets : null;
  // Describe it reads the text on the device, so it works without AI too (AI only fills gaps and reads receipts)
  const mode = resolveEntryMode({ editId, preset, defaultMethod: parseEntryMethod(app.profile.default_entry_method), aiReady: true, override });
  const receiptMode = receipt === txnSheet || mode === "receipt";
  const formMode = Boolean(mine) || mode === "manual";
  // The Describe it / Form switch only makes sense for a plain new entry.
  const canSwitch = open && !editId && !receiptMode && !(preset && Object.keys(preset).length > 0);
  const [first, ...rest] = mine ?? [];
  const switchTo = (method: EntryMethod) => {
    setHandoff(null);
    setSwitched({ sheet: txnSheet, method });
  };
  useShortcut("entry.describe", () => switchTo("ai"), canSwitch);
  useShortcut("entry.form", () => switchTo("manual"), canSwitch);

  return (
    <Sheet open={open} onClose={close} title={receiptMode ? "Read a receipt" : editId ? "Edit transaction" : "Add transaction"}>
      {open && canSwitch ? (
        <Segmented
          ariaLabel="Entry method"
          className="mb-4 w-full [&>button]:flex-1"
          value={formMode ? "manual" : "ai"}
          onChange={switchTo}
          options={[
            {
              value: "ai",
              label: (
                <span className="inline-flex items-center gap-2">
                  Describe it <ShortcutHint id="entry.describe" />
                </span>
              ),
            },
            {
              value: "manual",
              label: (
                <span className="inline-flex items-center gap-2">
                  Form <ShortcutHint id="entry.form" />
                </span>
              ),
            },
          ]}
        />
      ) : null}
      {open && receiptMode ? <ReceiptFlow onDone={close} /> : null}
      {open && !receiptMode && !formMode ? <DescribeEntry initialText={text} onReceipt={() => setReceipt(txnSheet)} onEdit={(presets) => setHandoff({ sheet: txnSheet, presets })} /> : null}
      {open && !receiptMode && formMode ? (
        <EntryForm
          onReceipt={() => setReceipt(txnSheet)}
          key={editId ?? JSON.stringify(mine ?? preset ?? {})}
          editId={editId}
          preset={first ?? preset}
          initialQueue={rest}
        />
      ) : null}
    </Sheet>
  );
}
