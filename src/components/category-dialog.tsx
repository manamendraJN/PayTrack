"use client";

import { useState } from "react";
import { Alert, Button, Dialog, Field, Input, Switch } from "@/components/ui";
import { must, useAction, useCategories } from "@/lib/queries";
import { t } from "@/lib/i18n";
import { getSupabase } from "@/lib/supabase/client";
import type { Category } from "@/lib/types";

/** Categorical palette, in validated order (light-mode steps). */
export const CATEGORY_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];

interface CategoryDialogProps {
  open: boolean;
  onClose: () => void;
  category?: Category | null;
}

export function CategoryDialog(props: CategoryDialogProps) {
  return props.open ? <CategoryForm {...props} /> : null;
}

function CategoryForm({ open, onClose, category }: CategoryDialogProps) {
  const cats = useCategories();
  const editing = Boolean(category);
  const list = cats.data ?? [];
  const othersPct = list.filter((c) => c.is_active && c.id !== category?.id).reduce((s, c) => s + c.percentage, 0);

  const [name, setName] = useState(category?.name ?? "");
  const [color, setColor] = useState(() => {
    if (category) return category.color;
    const used = new Set(list.map((c) => c.color.toLowerCase()));
    return CATEGORY_COLORS.find((c) => !used.has(c)) ?? CATEGORY_COLORS[list.length % 8];
  });
  const [pct, setPct] = useState(() =>
    category ? String(category.percentage) : String(Math.max(0, Math.round((100 - othersPct) * 100) / 100)),
  );
  const [isSavings, setIsSavings] = useState(category?.is_savings ?? true);
  const [error, setError] = useState<string | null>(null);

  const save = useAction(
    async () => {
      const payload = { name: name.trim(), color, percentage: Number(pct), is_savings: isSavings };
      if (category) return must(getSupabase().from("categories").update(payload).eq("id", category.id));
      const maxOrder = list.reduce((m, c) => Math.max(m, c.sort_order), 0);
      return must(getSupabase().from("categories").insert({ ...payload, sort_order: maxOrder + 1 }));
    },
    { tables: ["categories"], success: editing ? t("Category updated") : t("Category added") },
  );

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const p = Number(pct);
    let err: string | null = null;
    if (!name.trim()) err = t("Enter a category name.");
    else if (list.some((c) => c.id !== category?.id && c.name.trim().toLowerCase() === name.trim().toLowerCase()))
      err = t("A category with that name already exists.");
    else if (!Number.isFinite(p) || p < 0 || p > 100) err = t("Percentage must be between 0 and 100.");
    else if ((category?.is_active ?? true) && othersPct + p > 100.0001)
      err = t("Only {pct}% is left to allocate.", { pct: Math.max(0, 100 - othersPct).toFixed(2) });
    setError(err);
    if (!err) save.mutate(undefined, { onSuccess: onClose });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={editing ? t("Edit category") : t("Add category")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("Cancel")}</Button>
          <Button type="submit" form="category-form" loading={save.isPending}>{editing ? t("Save") : t("Add category")}</Button>
        </>
      }
    >
      <form id="category-form" onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label={t("Name")} required>
          {(p) => <Input {...p} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={t("e.g. Emergency Fund")} />}
        </Field>
        <Field label={t("Allocation percentage")} hint={t("{pct}% available", { pct: Math.max(0, 100 - othersPct).toFixed(2) })}>
          {(p) => (
            <div className="relative">
              <Input {...p} type="number" inputMode="decimal" min={0} max={100} step="0.01" value={pct} onChange={(e) => setPct(e.target.value)} className="pr-8" />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">%</span>
            </div>
          )}
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t("Colour")}</legend>
          <div className="flex flex-wrap gap-2">
            {CATEGORY_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={`${t("Colour")} ${c}`}
                aria-pressed={color === c}
                className="grid h-10 w-10 place-items-center rounded-full border-2 transition-colors"
                style={{ borderColor: color === c ? c : "transparent" }}
              >
                <span className="h-7 w-7 rounded-full" style={{ background: c }} />
              </button>
            ))}
          </div>
        </fieldset>
        <Switch
          checked={isSavings}
          onChange={setIsSavings}
          label={t("Counts as savings")}
          description={t("Included in total accumulated savings. Turn off for spending categories.")}
        />
      </form>
    </Dialog>
  );
}
