"use client";

import { fmtNumber } from "../format";
import { downloadBlob } from "../utils";
import type { Cell, ColType, Report, Section } from "./report";

function typeOf(section: Section, row: Record<string, Cell>, key: string): ColType {
  if (section.kind === "summary" && key === "value") return (row._type as ColType) ?? "text";
  return section.columns.find((c) => c.key === key)?.type ?? "text";
}

/** Human-readable cell text (PDF + CSV). Money has 2 decimals, no currency. */
function text(value: Cell, type: ColType): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string") return value;
  switch (type) {
    case "money":
      return fmtNumber(value, 2);
    case "hours":
      return value.toFixed(2);
    case "pct":
      return `${fmtNumber(value, 2)}%`;
    case "int":
      return String(Math.round(value));
    default:
      return String(value);
  }
}

const isNumeric = (t: ColType) => t !== "text";

/* -------------------------------------------------------------------------- */
/* CSV                                                                         */
/* -------------------------------------------------------------------------- */

function csvEscape(s: string) {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCsv(report: Report) {
  const lines: string[] = [];
  const multi = report.sections.length > 1;
  lines.push(csvEscape(`${report.title} — ${report.period}`));
  lines.push(csvEscape(`Currency: ${report.meta.currency}`));
  lines.push("");
  for (const s of report.sections) {
    if (multi) lines.push(csvEscape(s.title));
    lines.push(s.columns.map((c) => csvEscape(c.header)).join(","));
    for (const r of s.rows) {
      // raw numbers (no thousands separators) for spreadsheet compatibility
      lines.push(
        s.columns
          .map((c) => {
            const v = r[c.key];
            const t = typeOf(s, r, c.key);
            if (typeof v === "number") return t === "money" ? v.toFixed(2) : t === "hours" ? v.toFixed(2) : String(v);
            return csvEscape(text(v ?? null, t));
          })
          .join(","),
      );
    }
    if (s.totals) {
      lines.push(
        s.columns
          .map((c) => {
            const v = s.totals![c.key];
            return typeof v === "number" ? v.toFixed(2) : csvEscape(String(v ?? ""));
          })
          .join(","),
      );
    }
    lines.push("");
  }
  // BOM so Excel opens UTF-8 correctly
  downloadBlob(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), `${report.fileBase}.csv`);
}

/* -------------------------------------------------------------------------- */
/* PDF                                                                         */
/* -------------------------------------------------------------------------- */

export async function exportPdf(report: Report) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const wide = report.sections.some((s) => s.columns.length > 7);
  const doc = new jsPDF({ orientation: wide ? "landscape" : "portrait", unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  const blue: [number, number, number] = [37, 99, 235];
  const ink: [number, number, number] = [15, 15, 18];
  const muted: [number, number, number] = [85, 85, 95];

  // Header band
  doc.setFillColor(...blue);
  doc.rect(0, 0, W, 78, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(report.title, M, 36);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text(`${report.period}  ·  Amounts in ${report.meta.currency}`, M, 56);
  doc.setFontSize(9);
  const gen = `Generated ${report.meta.generatedAt.toLocaleString("en-GB")}`;
  doc.text(gen, W - M - doc.getTextWidth(gen), 36);
  if (report.meta.owner) {
    doc.text(report.meta.owner, W - M - doc.getTextWidth(report.meta.owner), 56);
  }

  let y = 104;
  for (const s of report.sections) {
    if (y > H - 120) {
      doc.addPage();
      y = 56;
    }
    doc.setTextColor(...ink);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12.5);
    doc.text(s.title, M, y);
    y += 8;

    const head = s.kind === "summary" ? [] : [s.columns.map((c) => c.header)];
    const body = s.rows.map((r) => s.columns.map((c) => text(r[c.key] ?? null, typeOf(s, r, c.key))));
    const foot = s.totals ? [s.columns.map((c) => text(s.totals![c.key] ?? null, c.type))] : undefined;

    autoTable(doc, {
      startY: y,
      head,
      body,
      foot,
      margin: { left: M, right: M },
      theme: s.kind === "summary" ? "plain" : "striped",
      styles: { font: "helvetica", fontSize: 8.5, cellPadding: 5, textColor: ink, lineColor: [226, 226, 230], lineWidth: s.kind === "summary" ? 0 : 0.5 },
      headStyles: { fillColor: [241, 241, 243], textColor: ink, fontStyle: "bold" },
      footStyles: { fillColor: [232, 239, 255], textColor: ink, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [250, 250, 251] },
      columnStyles:
        s.kind === "summary"
          ? { 0: { textColor: muted, cellWidth: 220 }, 1: { fontStyle: "bold", halign: "right" } }
          : Object.fromEntries(s.columns.map((c, i) => [i, { halign: isNumeric(c.type) ? "right" : "left" }])),
      didParseCell: (data) => {
        if (s.kind === "summary" && data.section === "body") {
          const row = s.rows[data.row.index];
          if (data.column.index === 1) data.cell.text = [text(row.value, (row._type as ColType) ?? "text")];
          if (String(row.label).startsWith("Total monthly salary")) data.cell.styles.fillColor = [232, 239, 255];
        }
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = (doc as any).lastAutoTable.finalY + 14;
    if (s.note) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8.5);
      doc.setTextColor(...muted);
      doc.text(s.note, M, y);
      y += 14;
    }
    y += 14;
  }

  // Footer with page numbers
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...muted);
    doc.text("PayTrack · Personal salary & savings report", M, H - 20);
    const p = `Page ${i} of ${pages}`;
    doc.text(p, W - M - doc.getTextWidth(p), H - 20);
  }

  doc.save(`${report.fileBase}.pdf`);
}

/* -------------------------------------------------------------------------- */
/* XLSX                                                                        */
/* -------------------------------------------------------------------------- */

const NUMFMT: Record<ColType, string | undefined> = {
  text: undefined,
  money: "#,##0.00",
  hours: "0.00",
  int: "0",
  pct: '0.00"%"',
};

export async function exportXlsx(report: Report) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "PayTrack";
  wb.created = report.meta.generatedAt;
  const used = new Set<string>();

  for (const s of report.sections) {
    let name = s.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31).trim();
    let n = 2;
    while (used.has(name)) name = `${s.title.slice(0, 27)} (${n++})`;
    used.add(name);
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 4 }] });

    ws.getCell("A1").value = report.title;
    ws.getCell("A1").font = { bold: true, size: 14 };
    ws.getCell("A2").value = `${report.period} · Amounts in ${report.meta.currency}`;
    ws.getCell("A2").font = { color: { argb: "FF55555F" } };

    const header = ws.getRow(4);
    s.columns.forEach((c, i) => {
      const cell = header.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F1F3" } };
      cell.border = { bottom: { style: "thin", color: { argb: "FFC9C9D1" } } };
      cell.alignment = { horizontal: isNumeric(c.type) ? "right" : "left" };
    });

    let rowIdx = 5;
    for (const r of s.rows) {
      const row = ws.getRow(rowIdx++);
      s.columns.forEach((c, i) => {
        const t = typeOf(s, r, c.key);
        const cell = row.getCell(i + 1);
        cell.value = r[c.key] ?? null;
        const fmt = NUMFMT[t];
        if (fmt && typeof r[c.key] === "number") cell.numFmt = fmt;
        if (s.kind === "summary" && c.key === "value") cell.alignment = { horizontal: "right" };
      });
    }
    if (s.totals) {
      const row = ws.getRow(rowIdx++);
      s.columns.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        cell.value = s.totals![c.key] ?? null;
        cell.font = { bold: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EFFF" } };
        const fmt = NUMFMT[c.type];
        if (fmt && typeof s.totals![c.key] === "number") cell.numFmt = fmt;
      });
    }
    if (s.note) {
      rowIdx++;
      ws.getRow(rowIdx).getCell(1).value = s.note;
      ws.getRow(rowIdx).getCell(1).font = { italic: true, color: { argb: "FF55555F" } };
    }
    s.columns.forEach((c, i) => {
      const values = [c.header, ...s.rows.map((r) => text(r[c.key] ?? null, typeOf(s, r, c.key)))];
      ws.getColumn(i + 1).width = Math.min(48, Math.max(10, ...values.map((v) => v.length + 2)));
    });
  }

  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(
    new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    `${report.fileBase}.xlsx`,
  );
}
