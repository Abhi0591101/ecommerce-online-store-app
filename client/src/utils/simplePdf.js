/**
 * Minimal single-page text PDF (no dependencies) for invoices / receipts.
 */

const escapePdfText = (s) =>
  String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');

/**
 * @param {string} filename
 * @param {{ title: string, lines: string[] }} doc
 */
export function downloadSimplePdf(filename, { title, lines }) {
  const pageW = 595;
  const pageH = 842;
  const left = 50;
  let y = pageH - 56;
  const content = [];

  const write = (text, size = 11, bold = false) => {
    const safe = escapePdfText(text).slice(0, 110);
    content.push('BT');
    content.push(`/${bold ? 'F2' : 'F1'} ${size} Tf`);
    content.push(`${left} ${y} Td`);
    content.push(`(${safe}) Tj`);
    content.push('ET');
    y -= size + 8;
  };

  write('JAPTO.IN', 14, true);
  write(String(title || 'Receipt'), 16, true);
  write(`Generated: ${new Date().toLocaleString('en-IN')}`, 9);
  y -= 6;
  write('----------------------------------------------', 10);
  (Array.isArray(lines) ? lines : []).forEach((line) => {
    if (y < 60) return;
    write(String(line || ''), 11);
  });
  y -= 4;
  write('----------------------------------------------', 10);
  write('Thank you for using Japto.in', 10);

  const stream = content.join('\n');
  const objects = [];
  objects.push('1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n');
  objects.push('2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n');
  objects.push(
    `3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>endobj\n`
  );
  objects.push(
    `4 0 obj<< /Length ${stream.length} >>stream\n${stream}\nendstream\nendobj\n`
  );
  objects.push('5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n');
  objects.push('6 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>endobj\n');

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj) => {
    offsets.push(pdf.length);
    pdf += obj;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  pdf += `startxref\n${xrefStart}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}
