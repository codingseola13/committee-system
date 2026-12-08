export interface ExportRow {
  [key: string]: string | number;
}

export interface PdfMetric {
  label: string;
  value: string | number;
  sub?: string;
  tone?: "neutral" | "teal" | "amber" | "green" | "red";
}

export interface PdfSection {
  title: string;
  subtitle?: string;
  rows: ExportRow[];
  emptyText?: string;
}

export interface PdfOptions {
  subtitle?: string;
  metrics?: PdfMetric[];
  sections?: PdfSection[];
  footnote?: string;
}

// Exact website logo from src/assets/mark.svg
const COMMITTASK_MARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 48 48">' +
  '<rect width="48" height="48" rx="14" fill="#17665d"/>' +
  '<path d="M32 15a13 13 0 1 0 0 18" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round"/>' +
  '<circle cx="33" cy="24" r="3" fill="#d6e8a5"/>' +
  "</svg>";

let cachedLogoPng: string | null = null;

async function renderWebsiteLogoPng(): Promise<string | null> {
  if (cachedLogoPng) return cachedLogoPng;
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  try {
    const svgDataUrl =
      "data:image/svg+xml;charset=utf-8," + encodeURIComponent(COMMITTASK_MARK_SVG);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = svgDataUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = 192;
    canvas.height = 192;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 192, 192);
    cachedLogoPng = canvas.toDataURL("image/png");
    return cachedLogoPng;
  } catch {
    return null;
  }
}

export function csvCell(value: unknown): string {
  let s = String(value ?? "");
  if (/^[\s]*[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

export function downloadCsv(title: string, rows: ExportRow[]): void {
  const keys = Object.keys(rows[0] || { Report: "" });
  const content =
    "\uFEFF" +
    [
      keys.map(csvCell).join(","),
      ...rows.map((row) => keys.map((k) => csvCell(row[k])).join(",")),
    ].join("\r\n");
  const url = URL.createObjectURL(
    new Blob([content], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = title + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const METRIC_TONES: Record<
  NonNullable<PdfMetric["tone"]>,
  { bg: [number, number, number]; border: [number, number, number]; ink: [number, number, number] }
> = {
  neutral: { bg: [244, 242, 234], border: [221, 214, 192], ink: [38, 53, 48] },
  teal: { bg: [230, 244, 242], border: [179, 221, 215], ink: [14, 82, 75] },
  amber: { bg: [253, 243, 223], border: [236, 203, 138], ink: [124, 66, 8] },
  green: { bg: [234, 245, 218], border: [185, 217, 139], ink: [20, 74, 63] },
  red: { bg: [253, 236, 236], border: [242, 184, 181], ink: [155, 28, 34] },
};

function isNumericCol(key: string, rows: ExportRow[]): boolean {
  const k = key.toLowerCase();
  if (/(expected|confirmed|present|absent|missed|qr|manual|rate|pending|ongoing|done|approved|returned|count|total)/.test(k)) {
    return true;
  }
  return rows.length > 0 && rows.every((r) => typeof r[key] === "number");
}

function columnWeight(key: string): number {
  const k = key.toLowerCase();
  if (/(title|metric|event|task|notes|description|absent members)/.test(k)) return 2.4;
  if (/(committee|member|assignee|entered|person)/.test(k)) return 1.65;
  if (/(time|due|date|review|state|status|id)/.test(k)) return 1.2;
  if (k === "absent" || k === "qr / manual") return 1.3;
  return 0.85;
}

function semanticTextColor(key: string, raw: string): [number, number, number] | null {
  const k = key.toLowerCase();
  const v = raw.trim().toLowerCase();
  if (k === "rate" && v.endsWith("%")) {
    const num = parseFloat(v);
    if (!Number.isNaN(num)) {
      if (num >= 75) return [20, 83, 60];
      if (num >= 40) return [138, 75, 8];
      return [155, 28, 34];
    }
  }
  if (k === "absent") {
    const num = parseInt(v, 10);
    if (!Number.isNaN(num)) {
      return num > 0 ? [155, 28, 34] : [20, 83, 60];
    }
  }
  if (/(status|review|state|method)/.test(k)) {
    if (v === "approved" || v === "confirmed" || v === "present" || v === "done" || v === "accepted") return [20, 83, 60];
    if (v === "awaiting review" || v === "manual" || v === "pending sync") return [138, 75, 8];
    if (v === "returned" || v === "needs review" || v === "overdue" || v === "absent" || v === "not timed in") return [155, 28, 34];
    if (v === "ongoing" || v === "qr") return [14, 82, 75];
  }
  return null;
}

export async function downloadPdf(
  title: string,
  context: string[],
  rows: ExportRow[],
  heading = "Committee report",
  options: PdfOptions = {},
): Promise<void> {
  const [{ jsPDF }, logoPng] = await Promise.all([
    import("jspdf"),
    renderWebsiteLogoPng(),
  ]);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentW = pageW - margin * 2;
  const bottomLimit = pageH - 20;

  // 1. Branded deep-forest header banner
  doc.setFillColor(15, 59, 54);
  doc.rect(0, 0, pageW, 34, "F");
  doc.setFillColor(197, 224, 99);
  doc.rect(0, 33, pageW, 1.4, "F");

  // Website logo (exact src/assets/mark.svg rendered at 192x192)
  if (logoPng) {
    doc.addImage(logoPng, "PNG", margin, 7.8, 13.5, 13.5);
  } else {
    doc.setFillColor(23, 102, 93);
    doc.roundedRect(margin, 8, 13, 13, 3.6, 3.6, "F");
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(1.3);
    doc.circle(margin + 6.2, 14.5, 3.4, "S");
    doc.setFillColor(23, 102, 93);
    doc.rect(margin + 8.1, 11.2, 3.2, 6.6, "F");
    doc.setFillColor(214, 232, 165);
    doc.circle(margin + 9.2, 14.5, 0.9, "F");
  }

  // Brand micro-label + heading
  doc.setTextColor(197, 224, 99);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("COMMITTASK  |  OFFICIAL REPORT", margin + 17, 12.2);

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16.5);
  doc.text(heading, margin + 17, 20.5);

  const subText =
    options.subtitle ||
    new Date().toLocaleString("en-PH", {
      timeZone: "Asia/Manila",
      dateStyle: "medium",
      timeStyle: "short",
    }) + " (Asia/Manila)";
  doc.setTextColor(198, 224, 215);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(subText, margin + 17, 26.8);

  let y = 41;

  // 2. Clean metadata summary card
  const metaPairs: Array<[string, string]> = [];
  const extraNotes: string[] = [];
  for (const c of context) {
    const idx = c.indexOf(":");
    if (idx > 0 && idx < 28 && c.length < 110) {
      metaPairs.push([c.slice(0, idx).trim(), c.slice(idx + 1).trim()]);
    } else {
      extraNotes.push(c);
    }
  }

  if (metaPairs.length) {
    const cols = 2;
    const colW = (contentW - 10) / cols;
    const rowCount = Math.ceil(metaPairs.length / cols);
    const boxH = rowCount * 10 + 6;
    doc.setFillColor(239, 244, 241);
    doc.setDrawColor(210, 224, 217);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, y, contentW, boxH, 3, 3, "FD");

    metaPairs.forEach(([k, v], i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = margin + 5 + col * (colW + 4);
      const ry = y + 6.5 + row * 10;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.2);
      doc.setTextColor(76, 102, 95);
      doc.text(k.toUpperCase(), x, ry);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.8);
      doc.setTextColor(18, 42, 39);
      const clipped = doc.splitTextToSize(v, colW - 2)[0] || v;
      doc.text(clipped, x, ry + 4.2);
    });
    y += boxH + 6;
  }

  // 3. Optional KPI summary cards
  const metrics = options.metrics?.slice(0, 4) || [];
  if (metrics.length) {
    const gap = 4;
    const cardW = (contentW - gap * (metrics.length - 1)) / metrics.length;
    const cardH = 22;
    metrics.forEach((m, i) => {
      const tone = METRIC_TONES[m.tone || "neutral"];
      const x = margin + i * (cardW + gap);
      doc.setFillColor(...tone.bg);
      doc.setDrawColor(...tone.border);
      doc.setLineWidth(0.35);
      doc.roundedRect(x, y, cardW, cardH, 3, 3, "FD");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(...tone.ink);
      doc.text(m.label.toUpperCase(), x + 4, y + 6.2);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.setTextColor(...tone.ink);
      doc.text(String(m.value), x + 4, y + 14.5);

      if (m.sub) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.2);
        doc.setTextColor(76, 102, 95);
        const subClip = doc.splitTextToSize(m.sub, cardW - 8)[0] || m.sub;
        doc.text(subClip, x + 4, y + 19.3);
      }
    });
    y += cardH + 7;
  }

  // Reusable formatted table renderer (supports single-table and multi-section reports)
  const renderTable = (
    tableRows: ExportRow[],
    sectionTitle?: string,
    sectionSub?: string,
    emptyText = "No records matched the selected filters.",
  ) => {
    if (sectionTitle) {
      if (y + 24 > bottomLimit) {
        doc.addPage();
        y = 18;
      }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(15, 59, 54);
      doc.text(sectionTitle, margin, y + 4);
      if (sectionSub) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(86, 108, 102);
        doc.text(sectionSub, margin, y + 8.6);
        y += 11.5;
      } else {
        y += 7;
      }
    }

    const keys = [...new Set(tableRows.flatMap((r) => Object.keys(r)))];
    if (!tableRows.length || !keys.length) {
      if (y + 18 > bottomLimit) {
        doc.addPage();
        y = 18;
      }
      doc.setFillColor(248, 250, 249);
      doc.setDrawColor(214, 224, 219);
      doc.roundedRect(margin, y, contentW, 15, 3, 3, "FD");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(84, 106, 100);
      doc.text(emptyText, pageW / 2, y + 9.2, { align: "center" });
      y += 20;
      return;
    }

    const weights = keys.map(columnWeight);
    const totalW = weights.reduce((a, b) => a + b, 0);
    const colWidths = weights.map((w) => (w / totalW) * contentW);
    const numericCols = keys.map((k) => isNumericCol(k, tableRows));

    const drawTableHeader = () => {
      doc.setFillColor(23, 102, 93);
      doc.roundedRect(margin, y, contentW, 8.5, 2, 2, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.8);
      doc.setTextColor(255, 255, 255);
      let cx = margin;
      keys.forEach((k, idx) => {
        const w = colWidths[idx];
        if (numericCols[idx]) {
          doc.text(k, cx + w - 2.5, y + 5.6, { align: "right" });
        } else {
          const label = doc.splitTextToSize(k, w - 4)[0] || k;
          doc.text(label, cx + 2.5, y + 5.6);
        }
        cx += w;
      });
      y += 9;
    };

    if (y + 18 > bottomLimit) {
      doc.addPage();
      y = 18;
    }
    drawTableHeader();

    tableRows.forEach((row, rowIdx) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.2);
      const cellLines = keys.map((k, idx) => {
        const val = row[k] === undefined || row[k] === null ? "" : String(row[k]);
        return doc.splitTextToSize(val, Math.max(8, colWidths[idx] - 5));
      });
      const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
      const rowH = maxLines * 4.0 + 4.4;

      if (y + rowH > bottomLimit) {
        doc.addPage();
        y = 18;
        drawTableHeader();
      }

      if (rowIdx % 2 === 1) {
        doc.setFillColor(245, 249, 247);
        doc.rect(margin, y, contentW, rowH, "F");
      }
      doc.setDrawColor(225, 234, 229);
      doc.setLineWidth(0.2);
      doc.line(margin, y + rowH, margin + contentW, y + rowH);

      let cx = margin;
      keys.forEach((k, idx) => {
        const w = colWidths[idx];
        const lines = cellLines[idx];
        const raw = row[k] === undefined || row[k] === null ? "" : String(row[k]);
        const semColor = semanticTextColor(k, raw);
        doc.setFont("helvetica", idx === 0 || semColor ? "bold" : "normal");
        doc.setFontSize(8.2);
        if (semColor) doc.setTextColor(...semColor);
        else doc.setTextColor(22, 46, 42);

        if (numericCols[idx]) {
          doc.text(lines, cx + w - 2.5, y + 4.8, { align: "right" });
        } else {
          doc.text(lines, cx + 2.5, y + 4.8);
        }
        cx += w;
      });
      y += rowH;
    });
    y += 7;
  };

  // 4. Primary table + optional additional sections (e.g. Absent / Missing Members)
  if (options.sections?.length) {
    for (const sec of options.sections) {
      renderTable(sec.rows, sec.title, sec.subtitle, sec.emptyText);
    }
  } else {
    renderTable(rows);
  }

  // 5. Optional disclaimer / notes box
  const footText = [options.footnote, ...extraNotes].filter(Boolean).join(" ");
  if (footText) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    const noteLines = doc.splitTextToSize(footText, contentW - 8);
    const noteH = noteLines.length * 3.8 + 6;
    if (y + noteH > bottomLimit) {
      doc.addPage();
      y = 18;
    }
    doc.setFillColor(246, 249, 247);
    doc.setDrawColor(220, 230, 224);
    doc.setLineWidth(0.25);
    doc.roundedRect(margin, y, contentW, noteH, 2.5, 2.5, "FD");
    doc.setTextColor(80, 102, 96);
    doc.text(noteLines, margin + 4, y + 5.2);
  }

  // 6. Page footers on every page
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setDrawColor(215, 226, 220);
    doc.setLineWidth(0.25);
    doc.line(margin, pageH - 13, pageW - margin, pageH - 13);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(102, 122, 116);
    doc.text("CommitTask  |  Committee Task Monitoring and Attendance", margin, pageH - 8.5);
    doc.text(`Page ${i} of ${total}`, pageW - margin, pageH - 8.5, { align: "right" });
  }

  doc.save(title + ".pdf");
}
