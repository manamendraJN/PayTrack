"use client";

import { useState } from "react";
import { Alert, Button, Dialog, Field, Input, Segmented, Select } from "@/components/ui";
import { todayISO } from "@/lib/format";
import { must, useAction, useCategories, usePrefs } from "@/lib/queries";
import { getSupabase } from "@/lib/supabase/client";

export type TxnKind = "deposit" | "withdrawal" | "transfer" | "adjustment";

export interface TxnPrefill {
  kind?: TxnKind;
  categoryId?: string;
  amount?: number; // cents
  forMonth?: string; // YYYY-MM
  note?: string;
}

interface TransactionDialogProps {
  open: boolean;
  onClose: () => void;
  prefill?: TxnPrefill;
}

export function TransactionDialog(props: TransactionDialogProps) {
  return props.open ? <TransactionForm {...props} /> : null;
}

function TransactionForm({ open, onClose, prefill }: TransactionDialogProps) {
  const { tz, currency } = usePrefs();
  const cats = useCategories();
  const list = cats.data ?? [];
  const active = list.filter((c) => c.is_active);
  const today = todayISO(tz);
  const [kind, setKind] = useState<TxnKind>(prefill?.kind ?? "deposit");
  const [categoryId, setCategoryId] = useState(prefill?.categoryId ?? active[0]?.id ?? "");
  const [toId, setToId] = useState(active[1]?.id ?? "");
  const [amount, setAmount] = useState(prefill?.amount ? (prefill.amount / 100).toFixed(2) : "");
  const [direction, setDirection] = useState<"+" | "-">("+");
  const [date, setDate] = useState(today);
  const [forMonth, setForMonth] = useState(prefill?.forMonth ?? today.slice(0, 7));
  const [note, setNote] = useState(prefill?.note ?? "");
  const [error, setError] = useState<string | null>(null);

  const save = useAction(
    async () => {
      const amt = Math.round(Number(amount) * 100) / 100;
      const fm = `${forMonth}-01`;
      const sb = getSupabase();
      if (kind === "transfer") {
        return must(sb.rpc("create_transfer", { p_from: categoryId, p_to: toId, p_amount: amt, p_date: date, p_for_month: fm, p_note: note.trim() || null }));
      }
      const signed = kind === "deposit" ? amt : kind === "withdrawal" ? -amt : direction === "+" ? amt : -amt;
      return must(
        sb.from("transactions").insert({ txn_date: date, for_month: fm, category_id: categoryId, type: kind, amount: signed, note: note.trim() || null }),
      );
    },
    { tables: ["transactions"], success: "Transaction recorded" },
  );

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(amount);
    let err: string | null = null;
    if (!categoryId) err = "Choose a category.";
    else if (!Number.isFinite(amt) || amt <= 0) err = "Enter an amount greater than zero.";
    else if (Math.round(amt * 100) !== amt * 100 && Math.abs(Math.round(amt * 100) - amt * 100) > 1e-6) err = "Use at most 2 decimal places.";
    else if (kind === "transfer" && (!toId || toId === categoryId)) err = "Choose two different categories.";
    else if (!date) err = "Choose a date.";
    else if (!forMonth) err = "Choose the salary month.";
    setError(err);
    if (!err) save.mutate(undefined, { onSuccess: onClose });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Record transaction"
      description="Actual money deposited, withdrawn or moved"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="txn-form" loading={save.isPending}>Save</Button>
        </>
      }
    >
      <form id="txn-form" onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <Segmented
          label="Transaction type"
          value={kind}
          onChange={setKind}
          className="w-full"
          options={[
            { value: "deposit", label: "Deposit" },
            { value: "withdrawal", label: "Withdraw" },
            { value: "transfer", label: "Transfer" },
            { value: "adjustment", label: "Adjust" },
          ]}
        />
        <div className={kind === "transfer" ? "grid grid-cols-2 gap-3" : ""}>
          <Field label={kind === "transfer" ? "From" : "Category"} required>
            {(p) => (
              <Select {...p} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                {list.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.is_active ? "" : " (disabled)"}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {kind === "transfer" && (
            <Field label="To" required>
              {(p) => (
                <Select {...p} value={toId} onChange={(e) => setToId(e.target.value)}>
                  {list.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </div>
        <div className="grid grid-cols-[auto_1fr] items-end gap-3">
          {kind === "adjustment" && (
            <Field label="Direction">
              {(p) => (
                <Select {...p} value={direction} onChange={(e) => setDirection(e.target.value as "+" | "-")} className="w-28">
                  <option value="+">Increase</option>
                  <option value="-">Decrease</option>
                </Select>
              )}
            </Field>
          )}
          <Field label={`Amount (${currency})`} required className={kind === "adjustment" ? "" : "col-span-2"}>
            {(p) => (
              <Input {...p} type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className="tabular" />
            )}
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Transaction date" required>
            {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
          </Field>
          <Field label="For salary month" required hint="Used for planned vs actual">
            {(p) => <Input {...p} type="month" value={forMonth} onChange={(e) => setForMonth(e.target.value)} />}
          </Field>
        </div>
        <Field label="Description / note">
          {(p) => <Input {...p} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />}
        </Field>
      </form>
    </Dialog>
  );
}
