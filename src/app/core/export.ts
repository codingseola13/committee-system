export interface ExportRow {
  [key: string]: string | number;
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
export async function downloadPdf(
  title: string,
  context: string[],
  rows: ExportRow[],
  heading = "Committee report",
): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF();
  let y = 22;
  doc.setFontSize(20);
  doc.setTextColor(23, 102, 93);
  doc.text(heading, 16, y);
  y += 12;
  doc.setTextColor(45, 65, 55);
  doc.setFontSize(10);
  const line = (text: string, bold = false) => {
    const lines = doc.splitTextToSize(text, 174);
    if (y + lines.length * 5 > 278) {
      doc.addPage();
      y = 20;
    }
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.text(lines, 16, y);
    y += lines.length * 5 + 4;
  };
  for (const c of context) line(c);
  y += 4;
  for (const row of rows) {
    const height = Object.entries(row).reduce(
      (sum, [k, v]) =>
        sum + doc.splitTextToSize(`${k}: ${v}`, 174).length * 5 + 4,
      4,
    );
    if (y + height > 278) {
      doc.addPage();
      y = 20;
    }
    for (const [k, v] of Object.entries(row))
      line(`${k}: ${v}`, k === "Metric");
    y += 4;
  }
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(110);
    doc.text(`${heading} | Page ${i} / ${total}`, 16, 289);
  }
  doc.save(title + ".pdf");
}
