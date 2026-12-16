/**
 * Any file in, clean order rows out.
 *
 * The import used to accept one thing: CSV. In this office the same order book
 * arrives as an Excel sheet, as a PDF of that sheet, as a Word table somebody
 * typed, or as a text export from an ERP. Asking the buyer to "save as CSV" is
 * asking them to do our work, so the browser reads the file itself.
 *
 * This smoke builds one file of each kind, byte for byte, and puts it through
 * the reader that ships in app.js:
 *
 *   · .xlsx  - a zip of XML, with a real Excel date serial and a date style
 *   · .docx  - a zip of XML holding a Word table
 *   · .pdf   - a real PDF, made with pdf-lib, text placed cell by cell
 *   · .csv / .txt - the plain cases, including a tab-separated file
 *
 * and one file of each kind that must be refused with a sentence a clerk can
 * act on: a scan with no text, and an old .xls/.doc (an OLE container).
 */
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { JSDOM } from 'jsdom';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const html = readFileSync('public/index.html', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');
const app = readFileSync('public/app.js', 'utf8');

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

/* ── a zip writer, because xlsx and docx are zips ─────────────── */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
const crc32 = (buf) => {
  let c = -1;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};

function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const raw = Buffer.from(f.data);
    const packed = f.store ? raw : zlib.deflateRawSync(raw);
    const method = f.store ? 0 : 8;
    const crc = crc32(raw);
    const name = Buffer.from(f.name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const enc = new TextEncoder();
const cell = (ref, value) => (value === null ? '' : `<c r="${ref}"><v>${value}</v></c>`);
const cellD = (ref, value) => `<c r="${ref}" s="1"><v>${value}</v></c>`;
const label = (ref, at) => `<c r="${ref}" t="s"><v>${at}</v></c>`;

/* An order sheet as Excel would store it: the shared strings are separate, the
   dates are serial numbers, and the date style is what says so. */
function xlsxFile() {
  const strings = ['Customer', 'Project', 'kWp', 'MT', 'PO Date', 'Due Date',
    'Sunrise Solar Pvt Ltd', 'Rooftop 500 kWp', '12.5',
    'Kirti Infra', 'Ground mount 250 kWp', '6'];
  const sheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
  <row r="1">${label('A1', 0)}${label('B1', 1)}${label('C1', 2)}${label('D1', 3)}${label('E1', 4)}${label('F1', 5)}</row>
  <row r="2">${label('A2', 6)}${label('B2', 7)}${cell('C2', 500)}${cell('D2', 12.5)}${cellD('E2', 46327)}${cellD('F2', 46366)}</row>
  <row r="3">${label('A3', 9)}${label('B3', 10)}${cell('C3', 250)}${cell('D3', 6)}${cellD('E3', 46328)}${cellD('F3', 46371)}</row>
</sheetData></worksheet>`;
  return zip([
    { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0"?><Types/>') },
    { name: 'xl/workbook.xml', data: enc.encode(`<?xml version="1.0"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(`<?xml version="1.0"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`) },
    { name: 'xl/styles.xml', data: enc.encode(`<?xml version="1.0"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="dd-mm-yyyy"/></numFmts>
  <cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs>
</styleSheet>`) },
    { name: 'xl/sharedStrings.xml', data: enc.encode(`<?xml version="1.0"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet) },
  ]);
}

/* A Word table, the shape a clerk types an order list into. */
function docxFile() {
  const para = (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const cell = (text) => `<w:tc>${para(text)}</w:tc>`;
  const row = (...cells) => `<w:tr>${cells.map(cell).join('')}</w:tr>`;
  const doc = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
  <w:p><w:r><w:t>Order book - week 48</w:t></w:r></w:p>
  <w:tbl>
    ${row('Customer', 'Project', 'kWp', 'MT', 'PO Date', 'Due Date')}
    ${row('Sunrise Solar Pvt Ltd', 'Rooftop 500 kWp', '500', '12.5', '01-11-2026', '10-12-2026')}
    ${row('Kirti Infra', 'Ground mount 250 kWp', '250', '6', '02/11/2026', '15/12/2026')}
  </w:tbl>
</w:body></w:document>`;
  return zip([
    { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0"?><Types/>') },
    { name: 'word/document.xml', data: enc.encode(doc) },
  ]);
}

/* A real PDF, the way a printed sheet looks: each cell placed on its own spot. */
async function pdfFile(rows) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const spacer = rows.length; // keep linters quiet about unused
  void spacer;
  const columns = [40, 210, 350, 410, 460, 530];
  let y = 740;
  for (const row of rows) {
    columns.forEach((x, i) => {
      if (row[i] === undefined) return;
      page.drawText(String(row[i]), { x, y, size: 9, font });
    });
    y -= 16;
  }
  return Buffer.from(await doc.save());
}

async function scanPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  page.drawRectangle({ x: 40, y: 500, width: 300, height: 180, borderWidth: 1 });
  return Buffer.from(await doc.save());
}

/* ── run app.js the way the page does ─────────────────────────── */
const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously' });
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
window.DecompressionStream = DecompressionStream;
window.TextDecoder = TextDecoder;
window.TextEncoder = TextEncoder;
const script = window.document.createElement('script');
script.textContent = app;
window.document.body.appendChild(script);

const read = (name, buf) => window.readTable(name, new Uint8Array(buf));
const orders = (grid) => window.ordersFromGrid(grid);

const SHEET_HEAD = ['Customer', 'Project', 'kWp', 'MT', 'PO Date', 'Due Date'];

console.log('the drop box says what it takes, and shows the ring while it reads');
{
  const box = window.importBoxHtml('t1');
  ok(/accept="\.xlsx,\.xlsm,\.xls,\.csv,\.tsv,\.txt,\.docx,\.doc,\.pdf"/.test(box),
    'the file picker accepts every format the reader knows');
  ok(/class="imp-ring"/.test(box), 'there is a spinning ring, in the panel that reads the file');
  ok(/id="t1Step"/.test(box) && /id="t1Done"/.test(box), 'a step line and a preview area follow it');
  ok(/Excel \.xlsx, Word \.docx, PDF, CSV/.test(box), 'the box spells out the formats instead of naming one');
  ok(/@keyframes imp-spin/.test(css) && /animation: imp-spin/.test(css), 'the ring actually turns');
  ok(/\.imp-box\.busy \.imp-ico/.test(css), 'and the box dims while a file is being read');
  ok(/\.imp-chip\.warn/.test(css), 'a column the reader could not match is flagged amber');
  ok(/\.imp-table th \{[^}]*position: sticky/s.test(css), 'the preview keeps its header while it scrolls');
}

console.log('\nExcel: shared strings, numbers, and real Excel dates');
{
  const out = await read('orders.xlsx', xlsxFile());
  ok(out.kind === 'Excel sheet "Orders"', 'the sheet is named after itself', out.kind);
  ok(out.grid.length === 3, 'three rows: the header and two orders', String(out.grid.length));
  ok(out.grid[0].join('|') === SHEET_HEAD.join('|'), 'the header row comes back cell by cell');
  ok(out.grid[1][0] === 'Sunrise Solar Pvt Ltd', 'and so does the first customer', out.grid[1][0]);
  ok(out.grid[1][4] === '2026-11-01', 'the date serial became a date, because the style said it was one', out.grid[1][4]);
  const built = orders(out.grid);
  ok(built.rows.length === 2, 'two orders were built from the sheet', String(built.rows.length));
  const r0 = built.rows[0];
  ok(r0.customer === 'Sunrise Solar Pvt Ltd' && r0.project === 'Rooftop 500 kWp', 'customer and project are mapped');
  ok(r0.kwp === 500 && r0.mt === 12.5, 'kWp and MT are numbers', `${r0.kwp} / ${r0.mt}`);
  ok(r0.po_date === '2026-11-01' && r0.due_date === '2026-12-10', 'and the dates survive the trip',
    `${r0.po_date} / ${r0.due_date}`);
  ok(r0.priority === 'Medium', 'a row with no priority gets the default, not an empty cell');
}

console.log('\nWord: a typed table, with a title line above it');
{
  const out = await read('orders.docx', docxFile());
  ok(out.kind === 'Word table', 'the table is picked over the paragraph around it', out.kind);
  ok(out.grid.length === 3, 'title line left out, three rows kept', String(out.grid.length));
  ok(out.grid[0].join('|') === SHEET_HEAD.join('|'), 'the header row is intact');
  const built = orders(out.grid);
  ok(built.rows.length === 2, 'two orders', String(built.rows.length));
  ok(built.rows[1].customer === 'Kirti Infra', 'second customer read', built.rows[1].customer);
  ok(built.rows[1].po_date === '2026-11-02', 'a DD/MM/YYYY date is read as a date', built.rows[1].po_date);
}

console.log('\nPDF: text placed cell by cell, put back into rows and columns');
{
  const buf = await pdfFile([
    ['Customer', 'Project', 'kWp', 'MT'],
    ['Sunrise Solar Pvt Ltd', 'Rooftop 500 kWp', '500', '12.5'],
    ['Kirti Infra', 'Ground mount', '250', '6'],
  ]);
  const out = await read('orders.pdf', buf);
  ok(out.kind === 'PDF', 'the PDF is recognised by its own first bytes, not its extension', out.kind);
  ok(out.grid.length === 3, 'three lines came out of the page', String(out.grid.length));
  ok(out.grid[0][0] === 'Customer' && out.grid[0][3] === 'MT', 'the header cells land in the right columns',
    out.grid[0].join('|'));
  const built = orders(out.grid);
  ok(built.rows.length === 2, 'two orders out of a PDF', String(built.rows.length));
  ok(built.rows[0].customer === 'Sunrise Solar Pvt Ltd', 'the customer text is whole', built.rows[0].customer);
  ok(built.rows[1].kwp === 250 && built.rows[1].mt === 6, 'numbers stay numbers', `${built.rows[1].kwp} / ${built.rows[1].mt}`);
}

console.log('\nDocument totals, review and page separation');
{
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page1 = doc.addPage([600, 800]);
  const page2 = doc.addPage([600, 800]);
  page1.drawText('OC Number', { x: 40, y: 700, size: 11, font });
  page1.drawText('OC/26-27/123', { x: 220, y: 700, size: 11, font });
  page1.drawText('Grand Total :', { x: 40, y: 650, size: 11, font });
  page1.drawText('15,10,400.00', { x: 220, y: 650, size: 11, font });
  page2.drawText('UNRELATED WORDS AT THE SAME POSITION', { x: 40, y: 700, size: 11, font });
  const out = await read('invoice.pdf', Buffer.from(await doc.save()));
  const parsed = window.extractDocumentOrder(out.grid, 'invoice.pdf');
  ok(parsed.order.ref === 'OC/26-27/123', 'page two does not corrupt page one reference', parsed.order.ref);
  ok(parsed.order.grand_total === 1510400, 'explicit grand total is read separately', String(parsed.order.grand_total));
  ok(parsed.order.rate === null, 'grand total does not become a per-MT rate');
  const ambiguous = window.extractDocumentOrder([['Grand Total: 1000.00'], ['Grand Total: 2000.00']], 'invoice.pdf');
  ok(ambiguous.order.grand_total === null, 'conflicting totals are not guessed');
  const rsTotal = window.extractDocumentOrder([['Grand Total', 'Rs. 1,18,000.00']], 'invoice.pdf');
  ok(rsTotal.order.grand_total === 118000, 'a grand total with Rs. currency is read');
  const oneCellLine = window.itemLines([['1 Solar Structure 10 KW', '₹10,000.00']]);
  ok(oneCellLine[0]?.desc === 'Solar Structure', 'item description remains visible when quantity shares its PDF text cell');
  const unlabelled = window.extractDocumentOrder([['Total before tax: 1000.00']], 'invoice_2026-12-12.pdf');
  ok(unlabelled.order.grand_total === null && unlabelled.order.po_date === null, 'no grand total or PO date is inferred from another field or filename');
  const dated = window.extractDocumentOrder([['OC Number','OC/26-27/111','PO Date','14/12/2026'], ['ERP Confirmation Date','15/12/2026']], 'order.pdf');
  ok(dated.order.po_date === '2026-12-14' && dated.order.conf_date === '2026-12-15', 'explicit dates are read after their own labels');
  const ocDate = window.extractDocumentOrder([['OC Date', '12/12/2026']], 'order.pdf');
  ok(ocDate.order.po_date === null && ocDate.order.conf_date === null && ocDate.order.due_date === null, 'OC date does not fill PO, confirmation or due dates');
  const dispatchDate = window.extractDocumentOrder([['Delivery / Dispatch', '28/10/2025']], 'order.pdf');
  ok(dispatchDate.order.po_date === null && dispatchDate.order.conf_date === null && dispatchDate.order.due_date === null, 'dispatch date does not fill PO, confirmation or due dates');
  const explicitOnly = window.extractDocumentOrder([['OC Date', '02/12/2026'], ['ERP Confirmation Date', '03/12/2026'], ['Delivery / Dispatch', '04/12/2026']], 'order.pdf');
  ok(explicitOnly.order.po_date === null && explicitOnly.order.conf_date === '2026-12-03', 'only a date under its own PO/confirmation label is used');
  const missingPo = window.extractDocumentOrder([['PO Date', 'OC Date', '12/12/2026']], 'order.pdf');
  ok(missingPo.order.po_date === null, 'a missing PO date does not steal the neighbouring OC date');
  const missingConf = window.extractDocumentOrder([['Confirmation Date', 'Delivery Date', '12/12/2026']], 'order.pdf');
  ok(missingConf.order.conf_date === null, 'a missing confirmation date does not steal the delivery date');
  const conflict = window.extractDocumentOrder([['PO Date', '01/12/2026'], ['PO Date', '02/12/2026']], 'order.pdf');
  ok(conflict.order.po_date === null, 'conflicting PO dates stay blank for review');
  const repeatedDate = window.extractDocumentOrder([['PO Date', '01/12/2026'], ['PO Date', '01/12/2026']], 'order.pdf');
  ok(repeatedDate.order.po_date === '2026-12-01', 'matching repeated dates are accepted');

  const review = window.importDocumentReviewHtml({customer: 'Sample Buyer', kwp: 12, ref: 'OC/26-27/999'});
  ok(/data-import-document="kwp"/.test(review) && /data-import-document="ref"/.test(review), 'capacity and reference can be reviewed and corrected');
  const totals = window.importGrandTotalsHtml([{customer:'Sample Buyer', grand_total:1510400}]);
  ok(/data-import-grand-total="0"/.test(totals) && /1510400/.test(totals), 'grand total is editable on the review');
  const mwp = window.extractDocumentOrder([['1 Structure', '1 MWp']], 'order.pdf');
  ok(mwp.order.kwp === 1000, 'MWp converts to kWp');
  const priced = window.extractDocumentOrder([
    ['Proforma Invoice To', 'Shipped To'], ['Example Buyer', 'Example Buyer'],
    ['# Description', 'Quantity', 'Rate', 'Taxable', 'IGST', 'Total'],
    ['1 Roof structure', '100.00 KW ₹12,800.00', '₹12,80,000.00 18% ₹2,30,400.00 ₹15,10,400.00'],
    ['Total (before Tax) :', '₹12,80,000.00'], ['Total Tax :', '₹2,30,400.00'],
    ['Grand Total :', '₹15,10,400.00'],
  ], 'document.pdf');
  ok(priced.order.document_values.taxable === 1280000 && priced.order.document_values.tax === 230400, 'labelled source taxable and tax are extracted');
  ok(priced.order.document_values.lines[0].rate === 12800 && priced.order.document_values.lines[0].unit === 'kw', 'source line rate and quantity unit stay together');
  ok(priced.order.document_values.lines[0].taxes === 'IGST 18%', 'the line tax is preserved as printed, not guessed as an order GST');
  ok(priced.order.rate === null && priced.order.gst === 18, 'per-kW source price stays out of the per-MT rate, while the printed IGST 18% is offered as GST');
  const wrapped = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Shipping Details'],
    ['Sample Buyer', 'Sample Buyer'],
    ['12 Main Road, Sample Nagar', '12 Main Road, Sample Nagar'],
    ['OC Number', 'OC/25-26/867', 'OC Date', '10/10/2025'],
    ['Delivery/Dispatch', '28/10/2025', 'OC Amendment', '0'],
    ['Date'],
    ['#', 'Description', 'HSN/SAC Code', 'Quantity', 'Rate', 'Taxable Amount', 'CGST', 'SGST', 'Total'],
    ['', 'Rate', 'Amount', 'Rate', 'Amount'],
    ['', '1', 'Solar Modules Mounting', '', '', '730890', '4.00 KW', '₹4,500.00', '₹18,000.00 9% ₹1,620.00 9% ₹1,620.00 ₹21,240.00'],
    ['', '', 'Structure'],
    ['', '', 'Item ID: FG000041'],
    ['', '', 'extra drawing note'],
    ['Total (before Tax) :', '₹18,000.00'],
    ['Total Tax :', '₹3,240.00'],
    ['Grand Total :', '₹21,240.00'],
  ], 'SampleBuyer_OC_25-26_867_2025-10-10.pdf');
  ok(wrapped.order.customer === 'Sample Buyer', 'buyer stops before an address line', wrapped.order.customer);
  ok(wrapped.order.project === 'Solar Modules Mounting Structure', 'wrapped item name continues before Item ID', wrapped.order.project);
  ok(wrapped.order.kwp === 4 && wrapped.order.rate === null && wrapped.order.gst === 18, 'kWp 4, no per-MT rate from per-kW, GST 18 from CGST+SGST', `${wrapped.order.kwp}/${wrapped.order.rate}/${wrapped.order.gst}`);
  ok(wrapped.order.po_date === null && wrapped.order.conf_date === null && wrapped.order.due_date === null, 'OC and dispatch dates are not saved as PO or confirmation dates');
  ok(wrapped.order.document_values.taxable === 18000 && wrapped.order.document_values.tax === 3240 && wrapped.order.document_values.lines[0].quantity === 4 && wrapped.order.document_values.lines[0].unit === 'kw' && wrapped.order.document_values.lines[0].rate === 4500 && wrapped.order.document_values.lines[0].taxes === 'CGST 9%, SGST 9%' && wrapped.order.grand_total === 21240, 'document values and wrapped line taxes are all kept');
  const kgRate = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Supplier'], ['Example Buyer', 'Example Supplier'],
    ['# Description', 'HSN/SAC Quantity Rate', 'CGST', 'SGST'],
    ['1 Solar Modules Mounting Structure', '730890 792.00 Kg ₹125.00 /Kg', '₹99,000.00 9% ₹8,910.00 9% ₹8,910.00'],
  ], 'sample.pdf');
  ok(kgRate.order.mt === 0.792 && kgRate.order.rate === 125000 && kgRate.order.gst === 18, 'a printed per-kg rate becomes per MT for weight lines, and CGST+SGST gives 18%', `${kgRate.order.mt}/${kgRate.order.rate}/${kgRate.order.gst}`);
  const kgPerMt = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Supplier'], ['Example Buyer', 'Example Supplier'],
    ['# Description', 'HSN/SAC Quantity Rate', 'CGST', 'SGST'],
    ['1 Solar Modules Mounting Structure', '730890 792.00 Kg ₹125,000.00 /MT', '₹99,000.00 9% ₹8,910.00 9% ₹8,910.00'],
  ], 'sample.pdf');
  ok(kgPerMt.order.rate === 125000, 'a printed per-MT rate is not multiplied again because the quantity is kg', String(kgPerMt.order.rate));
  const kgUnlabelled = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Supplier'], ['Example Buyer', 'Example Supplier'],
    ['# Description', 'HSN/SAC Quantity Rate', 'CGST', 'SGST'],
    ['1 Solar Modules Mounting Structure', '730890 792.00 Kg ₹125.00', '₹99,000.00 9% ₹8,910.00 9% ₹8,910.00'],
  ], 'sample.pdf');
  ok(kgUnlabelled.order.mt === 0.792 && kgUnlabelled.order.rate === null, 'a kg quantity alone does not convert an unlabelled rate to per MT');
  const mixedGst = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Supplier'], ['Example Buyer', 'Example Supplier'],
    ['# Description', 'HSN/SAC Quantity Rate', 'CGST', 'SGST'],
    ['1 Solar Modules Mounting Structure', '730890 500.00 Kg ₹125.00 /Kg', '₹62,500.00 9% ₹5,625.00 9% ₹5,625.00'],
    ['2 Installation Service', '9954 1 No ₹10,000.00', '₹10,000.00 12% ₹1,200.00 12% ₹1,200.00'],
  ], 'sample.pdf');
  ok(mixedGst.lines.length === 2 && mixedGst.order.mt === 0.5 && mixedGst.order.gst === null, 'a count/No. line is kept and mixed line GST stays blank', `${mixedGst.lines.length}/${mixedGst.order.mt}/${mixedGst.order.gst}`);
  const noGst = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Supplier'], ['Example Buyer', 'Example Supplier'],
    ['# Description', 'HSN/SAC Quantity Rate', 'CGST', 'SGST'],
    ['1 Solar Modules Mounting Structure', '730890 500.00 Kg ₹125.00 /Kg', '₹62,500.00 9% ₹5,625.00 9% ₹5,625.00'],
    ['2 Installation Service', '9954 1 No ₹10,000.00', '₹10,000.00'],
  ], 'sample.pdf');
  ok(noGst.order.gst === null, 'an item line without a printed GST keeps the order GST blank');
  const fileHint = window.suggestOrder([['OC Number','OC/25-26/867'], ['OC Date','10/10/2025']], 'SampleBuyer_OC_25-26_867_2025-10-10.pdf');
  ok(fileHint.customer === '' && fileHint._customerFromFilename === true, 'a filename only marks the buyer unverified and never fills the customer');
  const buyerFields = window.extractDocumentOrder([
    ["Buyer's Order No", 'PO/123'],
    ['Name and Address of Buyer'],
    ['Green Park Solar Pvt Ltd'],
    ['GSTIN', '27AAAAA0000A1Z5'],
  ], 'order.pdf');
  ok(buyerFields.order.customer === 'Green Park Solar Pvt Ltd', 'a buyer order number is not the buyer, and a company name with Park is kept whole', buyerFields.order.customer);
  const buyerStop = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Supplier'], ['Example Buyer', 'Example Supplier'],
    ['Delivery / Dispatch', '26/11/2026'],
    ['# Description', 'HSN/SAC', 'Quantity', 'Rate'],
    ['1 Solar Modules Mounting', '730890', '3,400.00Kg', '₹128.00'],
  ], 'Example_OC.pdf');
  ok(buyerStop.order.customer === 'Example Buyer', 'the buyer block stops before a delivery or table label', buyerStop.order.customer);
  const industrial = window.extractDocumentOrder([['Buyer Name: Green Industrial Solar Pvt Ltd']], 'doc.pdf');
  ok(industrial.order.customer === 'Green Industrial Solar Pvt Ltd', 'address words within an inline company name remain intact');
  const adjacentBuyer = window.extractDocumentOrder([['Buyer Name', 'Bright Solar Pvt Ltd'], ['Address', '44 Market Street']], 'doc.pdf');
  ok(adjacentBuyer.order.customer === 'Bright Solar Pvt Ltd', 'a buyer name in an adjacent cell is used rather than an address label');
  const uncertainBuyer = window.extractDocumentOrder([['Buyer Name: Green Industrial Solar']], 'doc.pdf');
  ok(uncertainBuyer.order.customer === '', 'an ambiguous company/address boundary is not truncated');
  const mixedPcs = window.extractDocumentOrder([
    ['Description', 'Quantity', 'Rate', 'IGST'],
    ['Solar Structure', '10 KW ₹1,000.00', '18%'], ['Accessories', '5 PCS ₹100.00', '5%'],
  ], 'doc.pdf');
  ok(mixedPcs.lines.length === 2 && mixedPcs.order.gst === null && mixedPcs.order.rate === null, 'PCS items participate in mixed GST and rate checks');
  const unsupported = window.extractDocumentOrder([
    ['Description', 'Quantity', 'Rate/kg', 'IGST'],
    ['Steel', '500 Kg ₹125.00 /kg', '18%'], ['Accessories', '5 BOXES ₹100.00', '5%'],
  ], 'doc.pdf');
  ok(unsupported.order.rate === null && unsupported.order.gst === null && unsupported.order.mt === null, 'unsupported item quantities prevent partial weight, rate and GST');
  const missingTax = window.extractDocumentOrder([
    ['Description', 'Quantity', 'Rate', 'IGST'],
    ['Solar Structure', '10 KW ₹1,000.00', '18%'], ['Accessories', '5 PCS ₹100.00'],
  ], 'doc.pdf');
  ok(missingTax.order.gst === null, 'a PCS item without tax prevents inferred order GST');
  const wrongHeader = window.extractDocumentOrder([
    ['Description', 'Quantity', 'Rate', 'Weight/kg', 'IGST'], ['Steel', '500 Kg ₹125.00', '18%'],
  ], 'doc.pdf');
  ok(wrongHeader.order.rate === null, 'an unrelated weight column does not label the rate');
  for (const unit of ['kw', 'MT']) {
    const conflictUnit = window.extractDocumentOrder([
      ['Description', 'Quantity', 'Rate/kg', 'IGST'], ['Steel', `500 Kg ₹125.00 /${unit}`, '18%'],
    ], 'doc.pdf');
    ok(conflictUnit.order.rate === null, `conflicting /${unit} line and /kg header do not produce an order rate`);
  }
  const conflictHeader = window.extractDocumentOrder([
    ['Description', 'Quantity', 'Rate/kw', 'IGST'], ['Steel', '500 Kg ₹125.00 /kg', '18%'],
  ], 'doc.pdf');
  ok(conflictHeader.order.rate === null, 'a per-kW header conflicts with a per-kg line');
  const supplierNext = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Example Supplier Ltd'], ['Example Buyer', 'Other supplier'],
  ], 'doc.pdf');
  ok(supplierNext.order.customer === 'Example Buyer', 'an adjacent supplier cell is not mistaken for the buyer block');
  const headerKg = window.extractDocumentOrder([
    ['Description', 'Quantity', 'Rate/kg', 'IGST'], ['Steel', '500 Kg ₹125.00', '18%'],
  ], 'doc.pdf');
  ok(headerKg.order.rate === 125000, 'a rate column explicitly labelled per kg can be converted');
  const genericTotal = window.extractDocumentOrder([['Total Amount', '₹1,18,000.00'], ['Structure', '1 MT']], 'doc.pdf');
  ok(genericTotal.order.document_values.taxable === null && genericTotal.order.rate === null, 'a generic total is not treated as pre-tax or converted into per-MT rate');
  const direct = window.extractDocumentOrder([['Rate per MT', '₹65,000.00'], ['GST %', '18']], 'document.pdf');
  ok(direct.order.rate === 65000 && direct.order.gst === 18, 'an explicitly labelled per-MT rate and GST are read');
  const conflictGst = window.extractDocumentOrder([['GST %', '18'], ['GST %', '12']], 'document.pdf');
  ok(conflictGst.order.gst === null, 'conflicting GST values are left blank');
  const fakeMoney = window.extractDocumentOrder([['Taxable Amount', '18%'], ['Rate per MT', '9%']], 'document.pdf');
  ok(fakeMoney.order.document_values.taxable === null && fakeMoney.order.rate === null, 'a percentage is never read as a rupee amount');
  const escaped = window.document.createElement('div');
  escaped.innerHTML = window.documentValuesEditorHtml({lines:[{description:'\"\'><img src=x onerror=alert(1)>'}]});
  ok(!escaped.querySelector('img'), 'document text cannot inject HTML into the review');
  const split = window.document.createElement('div');
  split.innerHTML = `<div data-document-values>${window.importSourceMissingHtml({taxable:123,lines:[]})}${window.importedValuesHtml(window.importSourceFoundHtml({taxable:123,lines:[]}), 'fixture.pdf')}</div>`;
  const sourceEditor = split.querySelector('[data-document-values]');
  const taxRow = split.querySelector('[data-param="document_tax"]');
  taxRow.querySelector('input').value = '15';
  taxRow.classList.add('skipped'); taxRow.hidden = true;
  ok(window.readDocumentValues(sourceEditor).tax === null && window.readDocumentValues(sourceEditor).taxable === 123, 'skipping a missing amount does not erase detected source totals');

  const priceSheet = orders([['Customer','Project','Rate per MT','GST %'], ['Example','Site','65000','18']]);
  ok(priceSheet.rows[0].rate === 65000 && priceSheet.rows[0].gst === 18, 'explicit rate per MT and GST columns are read');

  ok(window.readOcNumber(['PO Number | PO/26-27/101', 'OC Number | OC/26-27/202']) === 'OC/26-27/202', 'an OC reference is preferred over an earlier PO');
  ok(window.readOcNumber(['OC Date | 12/12/2026']) === '', 'an OC date is not mistaken for its number');
  const repeated = orders([['Customer','Project','kWp'],['Fixture A','Site A','10'],['Customer','Project','kWp'],['Fixture B','Site B','20']]);
  ok(repeated.rows.length === 2, 'a repeated page header never becomes a phantom order');
}

console.log('\nCSV and text: commas, tabs, semicolons, and a pipe table');
{
  const csv = 'Customer,Project,kWp,MT,PO Date\nSunrise Solar,500 kWp,500,12.5,01-11-2026\nKirti Infra,250 kWp,250,6,02-11-2026\n';
  const out = await read('orders.csv', Buffer.from(csv, 'utf8'));
  ok(out.kind === 'CSV', 'a CSV is still a CSV', out.kind);
  ok(orders(out.grid).rows.length === 2, 'two orders from the plain case');

  const tsv = 'Customer\tProject\tkWp\nSunrise Solar\t500 kWp\t500\nKirti Infra\t250 kWp\t250\n';
  const outTab = await read('orders.txt', Buffer.from(tsv, 'utf8'));
  ok(outTab.kind === 'tab-separated text', 'a tab export is read as tabs, not as one column', outTab.kind);
  ok(orders(outTab.grid).rows.length === 2, 'two orders from a tab file');

  const semi = 'Customer;Project;kWp\nSunrise Solar;500 kWp;500\nKirti Infra;250 kWp;250\n';
  const outSemi = await read('orders.csv', Buffer.from(semi, 'utf8'));
  ok(outSemi.kind === 'semicolon-separated text', 'a semicolon CSV is noticed', outSemi.kind);
  ok(orders(outSemi.grid).rows.length === 2, 'two orders from a semicolon file');
}

/* An OC, the way the office actually receives them: a title, a buyer block, an
   OC date, a dispatch date and a line item table. Not one column header. */
async function ocPdf(multiple = false, withTaxable = false, withBuyer = true) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const put = (text, x, y, size = 9) => page.drawText(text, { x, y, size, font });
  put('Order Confirmation | OC /26-27/817 | 2025-10-11', 30, 760, 10);
  if (withBuyer) {
    put('Name and Address of Buyer', 320, 700);
    put('Sample Solar EPC', 320, 688);
    put('& Power Solutions', 320, 676);
    put('GSTIN:27AAAAA0000A1Z5', 320, 664);
  }
  put('OC Date', 30, 640);
  put('11/10/2025', 150, 640);
  put('Delivery / Dispatch', 30, 620);
  put('25/10/2025', 150, 620);
  put('# Description', 30, 580);
  put('HSM/SAC', 250, 580);
  put('Quantity', 330, 580);
  put('1 Rooftop structure', 40, 564);
  put('9954', 250, 564);
  put('500 kWp', 330, 564);
  if (multiple) { put('2 Component', 40, 548); put('500 kWp', 330, 548); }
  if (withTaxable) { put('Taxable Amount', 30, 500); put('15,000.00', 200, 500); }
  return Buffer.from(await doc.save());
}

console.log('\nan OC is read for what it says, and the rest is asked for');
{
  // Pure suggestion logic first, without a dialog in the way.
  const grid = [
    ['Order Confirmation | OC /26-27/817 | 2025-10-11'],
    ['Name and Address of Buyer', '', '', 'Supplier'],
    ['Sample Solar EPC', '', '', 'Sample Supplier'],
    ['& Power Solutions', '', '', 'Pvt Ltd'],
    ['GSTIN:27AAAAA0000A1Z5'],
    ['OC Date', '11/10/2025'],
    ['Delivery / Dispatch', '25/10/2025'],
    ['# Description', 'HSN/SAC', 'Quantity'],
    ['1 Rooftop structure 500 kWp', '9954', '12.5'],
  ];
  const guess = window.suggestOrder(grid, 'Order Confirmation_OC_26-27_817_2025-10-11.pdf');
  ok(guess.customer === 'Sample Solar EPC & Power Solutions', 'the buyer block becomes the customer', guess.customer);
  ok(guess.po_date === null && guess.conf_date === null, 'OC Date and Delivery/Dispatch are not used as PO or confirmation dates', `${guess.po_date}/${guess.conf_date}`);
  ok(guess.due_date === null, 'the customer due date is left for us to type', String(guess.due_date));
  ok(guess.kwp === 500, 'kWp is taken only because the document says kWp', String(guess.kwp));
  ok(guess.project === '', 'a line item that is only words does not become the project', guess.project);

  const named = window.suggestOrder([['OC Number', 'OC/26-27/333'], ['Dispatch Date', '10/12/2026']], 'ACME SOLAR SOLUTIONS.pdf');
  ok(named.customer === '' && named._customerFromFilename === true, 'a filename marks the buyer unverified but is never saved as the customer');
  const notOrder = window.suggestOrder([['nothing useful here']], 'TDS_Sample Person.PDF');
  ok(notOrder.customer === '', 'a TDS certificate offers no customer at all, because it is not an order', notOrder.customer);
}

console.log('\nan OC is added up from its line items, not guessed');
{
  const grid = [
    ['Order Confirmation | OC /26-27/817 | 2025-10-11'],
    ['Name and Address of Buyer', '', 'Supplier'],
    ['Sample Solar EPC', '', 'Sample Supplier'],
    ['& Power Solutions', '', 'Pvt Ltd'],
    ['GSTIN:27AAAAA0000A1Z5'],
    ['OC Date', '11/10/2025'],
    ['Delivery / Dispatch', '25/10/2025'],
    ['# Description', 'HSN/SAC', 'Quantity', 'Rate'],
    ['1 Solar Modules Mounting', '730890', '30.00KW', '\u20b96,800.00'],
    ['2 Solar Modules Mounting', '730890', '10.00KW', '\u20b97,000.00'],
    ['3 Solar Modules Mounting', '730890', '4.80KW', '\u20b97,000.00'],
  ];
  const doc = window.extractDocumentOrder(grid, 'Order Confirmation_OC_26-27_817.pdf');
  ok(doc.lines.length === 3, 'three line items found', String(doc.lines.length));
  ok(doc.order.kwp === 44.8, 'and their quantities add up to 44.8 kWp', String(doc.order.kwp));
  ok(doc.order.project === 'Solar Modules Mounting', 'the item name becomes the project', doc.order.project);
  ok(doc.order.customer === 'Sample Solar EPC & Power Solutions', 'the buyer block is the customer');
  ok(doc.order.po_date === null && doc.order.conf_date === null,
    'OC and dispatch dates stay out of PO and confirmation dates');
  ok(window.askWhich([doc.order]).includes('po_date') && window.askWhich([doc.order]).includes('conf_date'),
    'missing PO and confirmation dates are asked for review');
  ok(doc.order.mt === null, 'MT stays empty, because this OC has no material weight');
  ok(window.askWhich([doc.order]).join(',') === 'capacity,po_date,conf_date,due_date,priority,sales_owner,rate,gst,grand_total,plan,remarks',
    'only the parameters the OC never named are asked for', window.askWhich([doc.order]).join(','));

  const kg = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Supplier'],
    ['Demo Enterprises', 'Sample Supplier'],
    ['Delivery / Dispatch', '26/11/2026'],
    ['# Description', 'HSN/SAC', 'Quantity', 'Rate'],
    ['1 Solar Modules Mounting', '730890', '3,400.00Kg', '\u20b9128.00'],
  ], 'Demo_Enterprises.pdf');
  ok(kg.order.mt === 3.4, 'a materials OC in Kg becomes 3.4 MT', String(kg.order.mt));
  ok(kg.order.kwp === null, 'and has no kWp, because a weight is not a capacity');
  ok(window.askWhich([kg.order]).includes('kwp'), 'missing kWp is asked for even if weight was found');
  const partial = {customer:'Fixture', o_des:2, o_pro:null, o_prd:null};
  ok(window.askWhich([partial]).includes('plan'), 'a partial delivery plan still asks for its missing days');
  const partialPlan = window.askFieldsHtml(partial, ['plan'], 'document');
  ok(!partialPlan.includes('name="ask_o_des"') && partialPlan.includes('name="ask_o_pro"') && partialPlan.includes('name="ask_o_prd"'), 'only the missing delivery-plan days are asked');
  const nameHint = window.extractDocumentOrder([['OC Number', 'OC/26-27/222'], ['1 Structure','10 KW']], 'Example_Solar_OC.pdf');
  ok(nameHint.order._customerFromFilename === true && nameHint.order.customer === '', 'a customer inferred only from the filename is marked unverified and not filled');
  ok(window.askWhich([kg.order]).join(',') === 'kwp,po_date,conf_date,due_date,priority,sales_owner,ref,rate,gst,grand_total,plan,remarks',
    'the parameters the weight-only OC never named are asked for', window.askWhich([kg.order]).join(','));

  const mms = window.extractDocumentOrder([
    ['Name and Address of Buyer', 'Supplier'],
    ['Sunrise Solar', 'Sample Supplier'],
    ['# Description', 'HSN/SAC', 'Quantity'],
    ['1 Solar Modules Mounting Structure', '730890', '500 kWp'],
  ], 'sunrise.pdf');
  ok(mms.order.structure_type === 'MMS',
    'the long form "Solar Modules Mounting Structure" is read as MMS', mms.order.structure_type);
}

/* Wait for the scan's Next, then take it: the card holds until then. */
const toReview = async () => {
  const btn = () => window.document.querySelector('#modalForm button[type="submit"]');
  for (let i = 0; i < 80; i += 1) {
    if (btn() && btn().classList.contains('accept')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (btn() && btn().classList.contains('accept')) btn().click();
  await new Promise((r) => setTimeout(r, 80));
};

console.log('\nthe dialog reads the OC and asks only for what is really missing');
{
  window.importModal();
  const bytes = await ocPdf();
  const input = window.document.querySelector('#ordImpFile');
  const file = {
    name: 'oc-817.pdf',
    size: bytes.length,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change'));
  await new Promise((r) => setTimeout(r, 2400));
  // The footer's Next carries the scan card on; it is a light green submit, and
  // it only wears that colour once the eleven points have finished.
  await toReview();

  const done = window.document.querySelector('#ordImpDone');
  ok(!!done.querySelector('details.imp-imported:not([open])'), 'detected values are grouped in a collapsed card');
  const imported = done.querySelector('details.imp-imported');
  ok(!imported.open && /Imported values/.test(imported.querySelector('summary').textContent), 'imported values are collapsed until requested');
  ok(imported.contains(done.querySelector('[data-import-document="kwp"]')), 'detected capacity is editable inside imported values');
  ok(!done.querySelector('[name="ask_kwp"]'), 'found kWp is not presented as a missing field');
  ok(!!done.querySelector('[name="ask_rate"]') && !imported.contains(done.querySelector('[name="ask_rate"]')), 'missing per-MT rate is asked outside imported values');
  imported.open = true;
  ok(imported.open && !!imported.querySelector('[data-doc-rate]'), 'the opened card contains editable source line details');

  ok(/Sample Solar EPC (&amp;|&) Power Solutions/.test(done.innerHTML), 'with the customer the document names');
  ok(/500 kWp/.test(done.innerHTML), 'and the kWp it states');
  ok(/line item/.test(done.innerHTML), 'the line items it added up are mentioned', (done.innerHTML.match(/\d+ line items?[^.]*/) || [''])[0]);
  const asks = [...window.document.querySelectorAll('[name^="ask_"]')].map((a) => a.name).sort();
  ok(asks.join(',') === 'ask_conf_date,ask_due_date,ask_grand_total,ask_gst,ask_mt,ask_mt_unit,ask_o_des,ask_o_prd,ask_o_pro,ask_po_date,ask_priority,ask_rate,ask_remarks,ask_sales_owner',
    'only the parameters the OC never named are asked for', asks.join(','));
  const cap = done.querySelector('.imp-capacity');
  ok(cap && [...cap.querySelectorAll('label > span:first-child')].map((x) => x.textContent).join(',') === 'Weight,Weight unit', 'only missing weight and its unit are shown when kWp was found');
  ok(cap && [...cap.querySelector('select').options].map((o) => o.value).join(',') === 'kg,MT' && cap.querySelector('select').value === 'kg', 'kg is the default and MT is also available');
  ok(!!cap.querySelector('.order-unit-picker svg[aria-hidden="true"]') && cap.querySelector('select').getAttribute('aria-label') === 'Weight unit', 'the native weight selector has a visible decorative chevron and accessible name');
  cap.querySelector('[name="ask_mt"]').value = '1000';
  cap.querySelector('select').value = 'kg';
  cap.querySelector('select').dispatchEvent(new window.Event('change', { bubbles: true }));
  ok(!cap.querySelector('[data-order-qty-hint]') && cap.querySelector('[name="ask_mt"]').value === '1000' && window.orderQtyMt('1000', 'kg') === 1, 'the extra line is removed and 1000 kg remains 1 MT');
  cap.querySelector('[name="ask_mt"]').value = '';
  cap.querySelector('select').value = 'kg';
  cap.querySelector('select').dispatchEvent(new window.Event('change', { bubbles: true }));
  ok(imported.querySelector('.imp-imported-show') && imported.querySelector('.imp-imported-hide') && imported.querySelector('.imp-imported-chevron svg'), 'imported values offers clear view and hide indicators');
  const salesOwnerRow = done.querySelector('[data-param="sales_owner"]');
  ok(salesOwnerRow && salesOwnerRow.nextElementSibling.id === 'ordImpDesign', 'design question is immediately after sales owner');
  ok(!/Their names go on Design/.test(done.querySelector('#ordImpDesignWho').textContent), 'designer explanation is not duplicated');
  const panel = window.document.querySelector('#ordImpScan');
  ok(!!panel && panel.hidden, 'and the scan panel has gone, leaving the rows');

  // The Design question, on the import card. Without it every order from a sheet
  // opened with nobody on Design, and the drawings sat in the pool.
  const designCard = window.document.querySelector('#ordImpDesign');
  ok(!!designCard, 'the review asks whether the design is already done');
  const designRadios = [...window.document.querySelectorAll('input[name="imp_design_ready"]')];
  ok(designRadios.map((r) => r.value).join(',') === 'no,yes', 'with No and Yes as the two answers');
  ok(designRadios[0].checked, 'and No is assumed, because a sheet of new orders has no drawings yet');
  const designWho = window.document.querySelector('#ordImpDesignWho');
  ok(!!designWho && designWho.hidden, 'so nobody is asked who made the drawing yet');
  const yesRadio = window.document.querySelector('input[name="imp_design_ready"][value="yes"]');
  yesRadio.checked = true;
  yesRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
  ok(!designWho.hidden, 'Yes opens the designers, because somebody has to be named');
  // The chips are the Design department: when there is nobody in it the card
  // says so rather than offering an empty row, and No stays the answer.
  const designChips = [...window.document.querySelectorAll('[data-act="imp-designer"]')];
  const designTeam = window.eval(`(((S.d || {}).deptPeople) || []).filter((p) => p.dept === 'Design')`);
  ok(designChips.length === designTeam.length,
    'the designers offered are the Design department, not a typed list', String(designChips.length));
  if (designChips.length) {
    designChips[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    ok(designChips[0].classList.contains('on') && designChips[0].getAttribute('aria-pressed') === 'true',
      'a chip presses on, so the answer is visible');
    designChips[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    ok(!designChips[0].classList.contains('on'), 'and off again, if it was the wrong person');
  } else {
    ok(/nobody is in the design department/i.test(designWho.textContent),
      'with nobody in Design the card says so instead of offering an empty row');
  }
  const noRadio = window.document.querySelector('input[name="imp_design_ready"][value="no"]');
  noRadio.checked = true;
  noRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
  ok(designWho.hidden, 'No puts the designers away again');

  // Skip is honest: it hides the question, not the value, and can be undone.
  const skipAll = window.document.querySelector('[data-imp-skipall]');
  ok(!!skipAll && /Skip all missing/.test(skipAll.textContent), 'step two offers Skip all missing');
  skipAll.click();
  const missRows = [...window.document.querySelectorAll('.imp-miss-row')];
  ok(missRows.length > 0 && missRows.every((row) => row.hidden), 'Skip all missing hides every question', String(missRows.length));
  ok(missRows.every((row) => [...row.querySelectorAll('input,select,textarea')].every((el) => el.disabled)), 'skipped controls cannot block browser validation');
  ok(!done.querySelector('details.imp-imported').hidden, 'skip all never hides detected values');
  ok(/Fill missing again/.test(skipAll.textContent), 'and the same button brings them back');
  skipAll.click();
  ok(missRows.every((row) => !row.hidden), 'the questions come back when asked for');
  ok(missRows.every((row) => [...row.querySelectorAll('input,select,textarea')].every((el) => !el.disabled)), 'restored questions can be edited again');

  const posted = [];
  window.fetch = async (url, init) => {
    posted.push({ url: String(url), body: init && init.body });
    if (String(url) === '/api/import-files') return { ok: true, status: 200, json: async () => ({ ok: true, storage: 'gdrive', fileId: 'fixture-file' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, created: 1, skipped: [], snapshot: null }) };
  };
  done.querySelector('[name="ask_grand_total"]').value = '12345.67';
  done.querySelector('[name="ask_rate"]').value = '55000';
  done.querySelector('[name="ask_gst"]').value = '18';
  done.querySelector('[data-doc-taxable]').value = '10000';
  done.querySelector('[data-doc-tax]').value = '1800';
  done.querySelector('[data-doc-rate]').value = '20';
  done.querySelector('[data-doc-taxes]').value = 'IGST 18%';
  done.querySelector('[data-import-document="kwp"]').value = '501';
  window.document.querySelector('#modalForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  const call = posted.find((p) => p.url === '/api/import');
  ok(!!call, 'Import goes straight through, with no form to fill in');
  const body = JSON.parse(call.body);
  const archived = posted.find((p) => p.url === '/api/import-files');
  ok(archived?.body.get('oc_ref') === 'OC/26-27/817' && body.rows[0].ref === 'OC/26-27/817', 'the same OC reference reaches the archive and order');
  ok(body.rows.length === 1 && body.rows[0].kwp === 501, 'carrying the corrected kWp from review', String(body.rows[0].kwp));
  ok(body.rows[0].customer === 'Sample Solar EPC & Power Solutions', 'and the customer it read');
  ok(body.rows[0].grand_total === 12345.67, 'the edited grand total reaches the import API');
  ok(body.rows[0].rate === 55000 && body.rows[0].gst === 18, 'the independently entered operational rate and GST reach the API');
  ok(body.rows[0].document_values.taxable === 10000 && body.rows[0].document_values.tax === 1800 && body.rows[0].document_values.lines[0].rate === 20 && body.rows[0].document_values.lines[0].taxes === 'IGST 18%', 'reviewed source figures reach the API separately');
  ok(body.rows[0].priority === 'Medium', 'and the defaults the book expects');
  ok(body.rows[0].design_ready === 'no',
    'and the answer on the card is written on the order, so Design is real work and not a ghost');

  // Step three is a receipt, not a refreshed dialog: success, the order details,
  // and the two things a clerk wants next.
  const success = window.document.querySelector('#ordImpSuccess');
  ok(!!success && !success.hidden, 'the dialog shows the success step');
  ok(/successfully/i.test(success.innerHTML), 'and says the order was added', (success.innerHTML.match(/[^>]*successfully[^<]*/i) || [''])[0]);
  ok(/Sample Solar EPC/.test(success.innerHTML), 'with the customer in the receipt');
  ok(/501 kWp/.test(success.innerHTML), 'and the corrected capacity in the receipt');
  ok(!!success.querySelector('[data-imp-another]'), 'Import another order is offered');
  const another = success.querySelector('[data-imp-another]');
  another.click();
  ok(success.hidden && !window.document.querySelector('#ordImpBox').hidden, 'Import another order returns to the upload box');
}

console.log('\nmultiple capacity lines must be explicitly checked');
{
  window.importModal();
  const bytes = await ocPdf(true);
  const input = window.document.querySelector('#ordImpFile');
  Object.defineProperty(input, 'files', { value: [{name:'multiple.pdf',size:bytes.length,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}], configurable:true });
  input.dispatchEvent(new window.Event('change'));
  await new Promise((r) => setTimeout(r, 2400));
  await toReview();
  const posted = [];
  window.fetch = async (url, init) => {
    posted.push({url:String(url),body:init && init.body});
    if (String(url) === '/api/import-files') return {ok:true,status:200,json:async()=>({ok:true,storage:'gdrive',fileId:'fixture'})};
    return {ok:true,status:200,json:async()=>({ok:true,created:1,skipped:[],snapshot:null})};
  };
  const checkbox = window.document.querySelector('[data-confirm-capacity]');
  ok(!!checkbox && !checkbox.checked, 'confirmation is initially unchecked');
  window.document.querySelector('#modalForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise((r) => setTimeout(r,150));
  ok(!posted.some((p) => p.url === '/api/import' || p.url === '/api/import-files'), 'neither archive nor order is written before confirmation');
  checkbox.checked = true;
  window.document.querySelector('[data-import-document="kwp"]').value = '500';
  window.document.querySelector('#modalForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise((r) => setTimeout(r,400));
  const sent = posted.find((p) => p.url === '/api/import');
  ok(sent && JSON.parse(sent.body).rows[0].kwp === 500, 'the reviewed and corrected capacity is sent');
}

console.log('\na filename suggestion cannot become an unverified customer');
{
  window.importModal();
  const bytes = await ocPdf(false, false, false);
  const input = window.document.querySelector('#ordImpFile');
  Object.defineProperty(input, 'files', { value: [{name:'Example_Solar_OC.pdf',size:bytes.length,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}], configurable:true });
  input.dispatchEvent(new window.Event('change'));
  await new Promise((r) => setTimeout(r, 2400));
  await toReview();
  const posted = [];
  window.fetch = async (url, init) => {
    posted.push({url:String(url),body:init && init.body});
    if (String(url) === '/api/import-files') return {ok:true,status:200,json:async()=>({ok:true,storage:'gdrive',fileId:'fixture'})};
    return {ok:true,status:200,json:async()=>({ok:true,created:1,skipped:[],snapshot:null})};
  };
  const customer = window.document.querySelector('[name="ask_customer"]');
  ok(!!customer && !customer.value && /Customer could not be verified/.test(window.document.querySelector('#ordImpDone').textContent), 'buyer not found in the PDF is requested, not guessed');
  window.document.querySelector('#modalForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise((r) => setTimeout(r,100));
  ok(!posted.length, 'a missing customer prevents both archive and import');
  customer.value = 'Verified Buyer';
  window.document.querySelector('#modalForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise((r) => setTimeout(r,300));
  const sent = posted.find((p) => p.url === '/api/import');
  ok(sent && JSON.parse(sent.body).rows[0].customer === 'Verified Buyer', 'the reviewer-confirmed buyer reaches the import');
}

console.log('\nmissing MT pricing is never silently inferred from a taxable total');
{
  window.importModal();
  const bytes = await ocPdf(false, true);
  const input = window.document.querySelector('#ordImpFile');
  Object.defineProperty(input, 'files', { value: [{name:'source.pdf',size:bytes.length,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}], configurable:true });
  input.dispatchEvent(new window.Event('change'));
  await new Promise((r) => setTimeout(r, 2400));
  await toReview();
  const posted = [];
  window.fetch = async (url, init) => {
    posted.push({url:String(url),body:init && init.body});
    if (String(url) === '/api/import-files') return {ok:true,status:200,json:async()=>({ok:true,storage:'gdrive',fileId:'fixture'})};
    return {ok:true,status:200,json:async()=>({ok:true,created:1,skipped:[],snapshot:null})};
  };
  window.document.querySelector('[name="ask_mt"]').value = '2000';
  const rateInput = window.document.querySelector('[name="ask_rate"]');
  ok(rateInput && rateInput.value === '', 'unknown per-MT rate is offered as a blank editable field');
  window.document.querySelector('[data-doc-add]').click();
  const sourceLines = window.document.querySelectorAll('[data-document-line]');
  ok(sourceLines.length === 2, 'another source line can be added in the real review');
  sourceLines[1].querySelector('[data-doc-description]').value = 'Second component';
  sourceLines[1].querySelector('[data-doc-rate]').value = '123';
  sourceLines[0].querySelector('[data-doc-remove]').click();
  ok(window.document.querySelectorAll('[data-document-line]').length === 1, 'a source line can be removed in the real review');
  window.document.querySelector('#modalForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise((r) => setTimeout(r,400));
  const sent = posted.find((p) => p.url === '/api/import');
  const row = sent ? JSON.parse(sent.body).rows[0] : {};
  ok(row.rate == null && row.mt === 2, 'weight entry does not turn taxable value into a rate');
  ok(row.document_values?.taxable === 15000, 'taxable value remains saved as a separate source amount');
  ok(row.document_values?.lines?.length === 1 && row.document_values.lines[0].description === 'Second component' && row.document_values.lines[0].rate === 123, 'added and removed source lines reach the import API');
  ok(row.document_values?.tax === null, 'an empty missing source amount remains null');
}

console.log('\nOC references are never guessed for mixed imports');
{
  ok(window.singleArchiveRef([{ ref: 'OC/26-27/817' }, { ref: 'OC/26-27/817' }]) === 'OC/26-27/817', 'one shared OC is used');
  ok(window.singleArchiveRef([{ ref: 'OC/1' }, { ref: 'OC/2' }]) === '', 'different references are not combined');
  ok(window.singleArchiveRef([{ ref: 'OC/1' }, {}]) === '', 'a missing reference is not guessed');
}

console.log('\nquantity units are preserved and reviewed for each order');
{
  const kgRows = orders([['Customer', 'Project', 'Quantity (KG)'], ['Acme', 'Site', '1250.5']]).rows;
  ok(kgRows[0].mt === 1.2505 && kgRows[0]._quantityUnit === 'kg', 'KG header is normalized exactly once');
  const mixed = orders([['Customer', 'Project', 'Quantity', 'Unit'], ['A', 'Site', '1500', 'kg'], ['B', 'Site', '2.5', 'tonne'], ['C', 'Site', '30', 'litres']]).rows;
  ok(mixed[0].mt === 1.5 && mixed[1].mt === 2.5 && mixed[2].mt === null && mixed[2]._quantityUnit === '', 'mixed and unknown units are distinguished');
  const doc = window.extractDocumentOrder([['Customer', 'Acme'], ['Steel structure', '0.5 kg']], 'oc.pdf');
  ok(doc.order.mt === 0.0005 && doc.order._quantityUnit === 'kg', 'document fractional kg is not rounded away');

  const csv = 'Customer,Project,Quantity,Unit\nA,Site,1500,kg\nB,Site,2.5,tonne\n';
  window.importModal();
  const input = window.document.querySelector('#ordImpFile');
  const bytes = new TextEncoder().encode(csv);
  Object.defineProperty(input, 'files', { value: [{ name: 'mixed.csv', size: bytes.length, arrayBuffer: async () => bytes.buffer }], configurable: true });
  input.dispatchEvent(new window.Event('change'));
  await new Promise((r) => setTimeout(r, 2400));
  await toReview();
  const controls = [...window.document.querySelectorAll('[data-import-quantity]')];
  ok(controls.length === 2 && controls[0].querySelector('select').value === 'kg' && controls[1].querySelector('select').value === 'MT', 'review has a unit picker for each row');
  controls[1].querySelector('input').value = '500';
  controls[1].querySelector('select').value = 'kg';
  controls[1].querySelector('select').dispatchEvent(new window.Event('change', { bubbles: true }));
  ok(!controls[1].querySelector('[data-order-qty-hint]') && window.orderQtyMt(controls[1].querySelector('input').value, controls[1].querySelector('select').value) === 0.5, 'the extra hint is hidden and the chosen unit still converts accurately');
  const posted = [];
  window.fetch = async (url, init) => {
    posted.push({ url: String(url), body: init && init.body });
    if (String(url) === '/api/import-files') return { ok: true, status: 200, json: async () => ({ ok: true, storage: 'gdrive', fileId: 'fixture-file' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, created: 2, skipped: [], snapshot: null }) };
  };
  window.document.querySelector('#modalForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  const call = posted.find((p) => p.url === '/api/import');
  const body = call && JSON.parse(call.body);
  ok(body && body.rows[0].mt === 1.5 && body.rows[1].mt === 0.5, 'the saved payload contains canonical MT once');
  ok(body && !('_quantityUnit' in body.rows[0]), 'review metadata is not sent');
}

console.log('\nthe reading panel shows what it is doing');
{
  const box = window.importBoxHtml('scan1');
  ok(/id="scan1Scan"/.test(box) && /class="imp-bar"/.test(box), 'the scan panel has a progress bar');
  ok(/id="scan1ScanFile"/.test(box), 'and names the file being read');
  ok(/@keyframes imp-spin/.test(css) && /\.imp-bar i \{[^}]*transition: width/s.test(css), 'the ring turns and the bar fills smoothly');
  ok(/\.imp-scan \{[^}]*animation: imp-in/s.test(css), 'the panel appears rather than snapping in');
}

console.log('\na table with a size is imported without being asked anything');
{
  const csvRows = 'Customer,Project,kWp,PO Date\nSunrise Solar,Rooftop 500,500,01-11-2026\nKirti Infra,Ground mount,250,02-11-2026\n';
  window.importModal();
  const input = window.document.querySelector('#ordImpFile');
  const bytes = new TextEncoder().encode(csvRows);
  const file = {
    name: 'orders.csv',
    size: bytes.length,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change'));
  await new Promise((r) => setTimeout(r, 2400));
  // The footer's Next carries the scan card on; it is a light green submit, and
  // it only wears that colour once the eleven points have finished.
  await toReview();
  const done = window.document.querySelector('#ordImpDone');
  ok(/2 orders ready/.test(done.innerHTML), 'the table is read as usual');
  const asks = [...window.document.querySelectorAll('[name^="ask_"]')].map((a) => a.name).sort();
  ok(asks.join(',') === 'ask_conf_date,ask_due_date,ask_kwp,ask_mt,ask_mt_unit,ask_o_des,ask_o_prd,ask_o_pro,ask_remarks,ask_sales_owner',
    'the columns the sheet never named are asked for, and the ones it did are not', asks.join(','));

  const posted = [];
  window.fetch = async (url, init) => {
    posted.push({ url: String(url), body: init && init.body });
    if (String(url) === '/api/import-files') return { ok: true, status: 200, json: async () => ({ ok: true, storage: 'gdrive', fileId: 'fixture-file' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, created: 2, skipped: [], snapshot: null }) };
  };
  window.document.querySelector('[name=ask_mt]').value = '250.5';
  ok(window.document.querySelector('[name=ask_mt_unit]').value === 'kg', 'the import uses kg by default');
  window.document.querySelector('#modalForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  const body = JSON.parse(posted.find((p) => p.url === '/api/import').body);
  ok(body.rows.length === 2, 'both rows are imported', String(body.rows.length));
  ok(body.rows.every((r) => r.mt === 0.2505), 'the default kg quantity is converted for both rows');
  ok(window.orderQtyMt('2.5', 'MT') === 2.5, 'an explicitly selected MT value remains in MT');
}

console.log('\nthe value on the file is the value of the order, and owners are suggested');
{
  // The OC prints its taxable amount. That is the order's value - the plant
  // must not be told "not priced" about a file that named the money.
  const grid = [
    ['Order Confirmation | OC /26-27/231 | 2026-11-19'],
    ['Name and Address of Buyer', '', 'Supplier'],
    ['Sample Solar EPC', '', 'Sample Supplier'],
    ['& Power Solutions', '', 'LIMITED'],
    ['OC Date', '19/11/2026'],
    ['Delivery / Dispatch', '02/12/2026'],
    ['# Description', 'HSN/SAC', 'Quantity'],
    ['1 Solar Modules Mounting', '730890', '12.5 MT'],
    ['Taxable Amount', '\u20b95,62,000.00'],
  ];
  const doc = window.extractDocumentOrder(grid, 'OC_26-27_231.pdf');
  ok(doc.order.mt === 12.5, 'the weight is read', String(doc.order.mt));
  ok(doc.order.taxable === 562000, 'the taxable amount is read', String(doc.order.taxable));
  ok(doc.order.rate === null, 'the taxable amount is not silently converted into a per-MT rate', String(doc.order.rate));
  ok(doc.order.ref === 'OC/26-27/231', 'the OC number is kept exactly as printed', doc.order.ref);
  ok(doc.order.po_date === null && doc.order.conf_date === null, 'OC and dispatch dates are not saved as PO or confirmation dates');
  ok(doc.order.due_date === null, 'and the customer due date is still ours to type', String(doc.order.due_date));

  // Who the owner box offers: Sales first, then management, and an account
  // that was created before the rename still counts as Sales.
  const names = window.eval(`(function () {
    S.d = S.d || {};
    S.d.users = [
      { sub: 'a', name: 'Suraj Chaudhari', dept: 'Sales' },
      { sub: 'b', name: 'Amol Sonar', dept: 'Management' },
      { sub: 'c', name: 'Ravi Patil', dept: 'Sales and Cordination' },
      { sub: 'd', name: 'Left Already', dept: 'Sales', active: 0 },
    ];
    S.d.deptPeople = [{ sub: 'c', name: 'Ravi Patil', dept: 'Sales and Cordination' }];
    return orderOwnerNames().join(',');
  })()`);
  ok(names === 'Ravi Patil,Suraj Chaudhari,Amol Sonar', 'Sales first, management after, no duplicates', names);
  const fieldHtml = window.eval(`salesOwnerField('smokeOwners', 'Suraj Chaudhari')`);
  ok(/list="smokeOwners"/.test(fieldHtml) && /<datalist id="smokeOwners">/.test(fieldHtml),
    'the box carries a suggestion list');
  ok(/value="Suraj Chaudhari"/.test(fieldHtml) && /<option value="Amol Sonar">/.test(fieldHtml),
    'with the stored name in it and management on the list');
}

console.log('\nthe delivery plan shows the days Settings is set to');
{
  const html = window.eval(`(function () {
    S.d = S.d || {};
    S.d.settings = { dur: { des: 5, apr: 2, pro: 7, qc: 1, dsp: 1 }, cap: 8 };
    return askFieldsHtml({ mt: 12 }, ['plan'], 'table');
  })()`);
  ok(/name="ask_o_des"[^>]*placeholder="5"/.test(html), 'the design box shows the 5 days that are set', (html.match(/placeholder="\d+"/g) || []).join(' '));
  ok(/name="ask_o_pro"[^>]*placeholder="7"/.test(html), 'and procurement the 7');
  ok(/name="ask_o_prd"[^>]*placeholder="2"/.test(html), 'and production is the plant\'s own sum: 12 MT at 8 MT/day');
  ok(/Default: 5 days/.test(html) && /Default: 7 days/.test(html), 'each box says what is set, under it');
  ok(/class="imp-plan-note"/.test(html), 'in the small grey line');
  ok(/\.imp-modal \.imp-miss-three label \{[^}]*grid-template-rows: auto 40px auto/s.test(css), 'delivery plan labels use aligned input rows');
  const noCapacity = window.askFieldsHtml({}, ['plan'], 'table');
  ok(/name="ask_o_prd"[^>]*placeholder="Automatic"/.test(noCapacity), 'production uses a clear Automatic placeholder when weight is unknown');
  const wrap = window.document.createElement('div');
  wrap.innerHTML = window.askFieldsHtml({ mt: 1.25 }, ['capacity', 'remarks', 'plan', 'rate', 'gst'], 'table');
  const unit = wrap.querySelector('[name="ask_mt_unit"]');
  const weight = wrap.querySelector('[name="ask_mt"]');
  ok(unit.value === 'kg' && weight.value === '1250' && window.orderQtyMt(weight.value, unit.value) === 1.25, 'an MT suggestion is displayed in kg without changing the saved weight');
  const fields = [...wrap.querySelectorAll('.imp-miss-row')].map((row) => row.dataset.param);
  ok(fields.slice(-2).join(',') === 'plan,remarks' && fields.indexOf('rate') < fields.indexOf('plan'), 'delivery plan and remarks are the final two questions');
  ok(!wrap.querySelector('.imp-capacity [data-order-qty-hint]'), 'the extra unit conversion line is absent');

}

console.log('\na table that is really missing something asks only for that');
{
  const csvRows = 'Customer,kWp\nSunrise Solar,500\nKirti Infra,250\n';
  window.importModal();
  const input = window.document.querySelector('#ordImpFile');
  const bytes = new TextEncoder().encode(csvRows);
  const file = {
    name: 'thin.csv',
    size: bytes.length,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change'));
  await new Promise((r) => setTimeout(r, 2400));
  // The footer's Next carries the scan card on; it is a light green submit, and
  // it only wears that colour once the eleven points have finished.
  await toReview();
  const names = [...window.document.querySelectorAll('[name^="ask_"]')].map((i) => i.name).sort();
  ok(names.join(',') === 'ask_conf_date,ask_due_date,ask_kwp,ask_mt,ask_mt_unit,ask_o_des,ask_o_prd,ask_o_pro,ask_po_date,ask_project,ask_remarks,ask_sales_owner,ask_structure_type',
    'every parameter the thin sheet left out is asked for, once', names.join(','));
  ok(/Missing parameters/.test(window.document.querySelector('#ordImpDone').innerHTML), 'and the panel says so');

  window.document.querySelector('[name="ask_project"]').value = 'Rooftop 500';
  const posted = [];
  window.fetch = async (url, init) => {
    posted.push({ url: String(url), body: init && init.body });
    if (String(url) === '/api/import-files') return { ok: true, status: 200, json: async () => ({ ok: true, storage: 'gdrive', fileId: 'fixture-file' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, created: 2, skipped: [], snapshot: null }) };
  };
  window.document.querySelector('#modalForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  const body = JSON.parse(posted.find((p) => p.url === '/api/import').body);
  ok(body.rows.every((r) => r.project === 'Rooftop 500'), 'the one project answer filled both rows');
  ok(body.rows.every((r) => r.po_date === null), 'and the dates that were skipped stay empty');
}

console.log('\nspacing is measured from the font, never guessed from the letters');
{
  // A PDF that draws one glyph at a time gives the position of every letter.
  // These runs are what the reader sees, so the spacing it decides here is the
  // spacing in the customer name.
  const glyphs = (text, x0, adv, y = 700, size = 10) =>
    [...text].map((ch, i) => ({ x: x0 + i * adv, y, size, text: ch, adv }));
  const cell = (runs) => window.gridFromRuns(runs)[0].cells[0];

  ok(cell(glyphs('Sampleword', 200, 5)) === 'Sampleword', 'letters drawn flush stay one word');
  const spaced = [...glyphs('Demo', 200, 5), { x: 220, y: 700, size: 10, text: ' ', adv: 2.8 }, ...glyphs('customer', 222.8, 5)];
  ok(cell(spaced) === 'Demo customer', 'a space the writer drew is kept', cell(spaced));
  const gapped = [...glyphs('Demo', 200, 5), ...glyphs('customer', 223, 5)];
  ok(cell(gapped) === 'Demo customer', 'a gap wider than the glyph is a space, even with no space character', cell(gapped));
  // The bug this fixes: "m" is a wide letter, so the next glyph starts further
  // along than the letters before it. That is not a space, and the advance says so.
  const wide = [
    { x: 200, y: 700, size: 10, text: 'a', adv: 5 },
    { x: 205, y: 700, size: 10, text: 'm', adv: 8.4 },
    { x: 213.4, y: 700, size: 10, text: 'h', adv: 5 },
  ];
  ok(cell(wide) === 'amh', 'a wide letter is not the end of a word', cell(wide));
  const glued = [...glyphs('Solar', 200, 5), ...glyphs('Modules', 226, 5)];
  ok(cell(glued) === 'SolarModules', 'two words drawn with no gap and no space stay exactly as drawn');
}

console.log('\na font named C2_0 is still a font');
{
  // Real generators name their fonts like this. Leaving the underscore out of
  // the name pattern meant the page had no fonts at all, and every letter came
  // back shifted, so a TDS read as "7+,6 '5$:,1*" instead of "THIS DRAWING".
  const cmap = '<</CIDInit /ProcSet findresource begin 12 dict begin begincmap '
    + '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def '
    + '1 begincodespacerange <0000> <FFFF> endcodespacerange '
    + '1 beginbfchar <0041> <0053> endbfchar endcmap end end>>';
  const objs = new Map([
    [1, { dict: '<</Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode 2 0 R>>', data: null }],
    [2, { dict: '<</Length 300>>', data: new TextEncoder().encode(cmap) }],
  ]);
  const fonts = window.pdfPageFonts('<</Resources<</Font<</C2_0 1 0 R>>>>>>', objs);
  ok(fonts.size === 1, 'the font is found under its real name', String(fonts.size));
  const decoded = window.pdfDecode(Uint8Array.from([0x00, 0x41]), fonts.get('C2_0'));
  ok(decoded === 'S', 'and its own character map is used', JSON.stringify(decoded));
}

console.log('\nwhat cannot be read says so, in words a clerk can act on');
{
  const bare = await scanPdf();
  let message = '';
  try {
    await read('scan.pdf', bare);
  } catch (err) {
    message = err.message;
  }
  ok(/no text in it/i.test(message) && /scan or a photo/i.test(message), 'a scan is refused as a scan', message.slice(0, 60));
  ok(/Excel or CSV, or paste/i.test(message), 'and it says what to send instead');

  const falseZip = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)]);
  let ole = '';
  try {
    await read('orders.xls', falseZip);
  } catch (err) {
    ole = err.message;
  }
  ok(/old \.xls workbook/i.test(ole), 'an old .xls is told to become .xlsx', ole.slice(0, 50));
  ok(/Save As \.xlsx/.test(ole), 'with the exact step named');

  let doc = '';
  try {
    await read('orders.doc', falseZip);
  } catch (err) {
    doc = err.message;
  }
  ok(/old \.doc file/i.test(doc) && /Save As \.docx/.test(doc), 'and an old .doc to become .docx');

  let wrong = '';
  try {
    await read('notes.txt', Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x0b, 0x0c, 0x0e, 0x0f, 0x10]));
  } catch (err) {
    wrong = err.message;
  }
  ok(/not text this reader can read/i.test(wrong), 'binary that is not a known format is refused, not half-read');
}

console.log('\na file with no header row says which columns it needs');
{
  let message = '';
  try {
    orders([['Totally', 'Unrelated'], ['1', '2']]);
  } catch (err) {
    message = err.message;
  }
  ok(/Could not find a header row/i.test(message), 'a grid with no known columns is refused', message.slice(0, 40));
  ok(/Customer, Project, kWp/.test(message), 'and it names the columns it was looking for');
  ok(/Totally, Unrelated/.test(message), 'and shows what the file did say');
}

console.log('\nthe preview shows before anything is saved');
{
  const out = await read('orders.xlsx', xlsxFile());
  const built = orders(out.grid);
  const html2 = window.previewHtml({
    parsed: out,
    rows: built.rows,
    mapped: built.header.idx,
    fields: [['customer', 'Customer'], ['project', 'Project'], ['kwp', 'kWp'], ['po_date', 'PO date']],
    note: 'Read from orders.xlsx.',
    problems: [],
  });
  ok(/2 orders ready/.test(html2), 'the count is stated');
  ok(/Sunrise Solar Pvt Ltd/.test(html2), 'the first rows are shown');
  ok(/imp-chip/.test(html2), 'each matched column has a chip');
  ok(/<table class="imp-table">/.test(html2), 'in a table the eye can check');
}

console.log('\nthe whole flow in the dialog: drop a file, see it, import it');
{
  const posted = [];
  let refuseArchive = true;
  window.fetch = async (url, init) => {
    posted.push({ url: String(url), body: init && init.body });
    if (String(url) === '/api/import-files') return { ok: true, status: 200, json: async () => refuseArchive ? ({ ok: true, storage: 'none', message: 'Archive unavailable' }) : ({ ok: true, storage: 'gdrive', fileId: 'fixture-file' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, created: 2, skipped: [], snapshot: null }) };
  };
  window.importModal();
  const input = window.document.querySelector('#ordImpFile');
  const bytes = xlsxFile();
  const file = new window.File([bytes], 'orders.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  file.arrayBuffer = async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change'));
  await new Promise((r) => setTimeout(r, 2400));
  // The footer's Next carries the scan card on; it is a light green submit, and
  // it only wears that colour once the eleven points have finished.
  await toReview();
  const done = window.document.querySelector('#ordImpDone');
  ok(!!done && !done.hidden, 'the dialog shows the preview once the file has been read');
  const scanPanel = window.document.querySelector('#ordImpScan');
  ok(!!scanPanel && scanPanel.hidden, 'and the reading panel has gone away');
  ok(/2 orders ready/.test(done.innerHTML), 'the preview states the count', (done.innerHTML.match(/\d+ orders? ready/) || [''])[0]);
  ok(/Sunrise Solar Pvt Ltd/.test(done.innerHTML), 'and shows the customers it found');
  ok(/<table class="imp-table">/.test(done.innerHTML), 'with the rows in a table');

  // A drop anywhere in the dialog counts, not only a drop on the dashed box: a
  // file that lands two pixels outside used to be the browser's and navigated
  // away from the app.
  const panel = window.document.querySelector('#modalForm');
  const dropped = new window.Event('drop', { bubbles: true, cancelable: true });
  dropped.dataTransfer = { files: [file] };
  panel.dispatchEvent(dropped);
  await new Promise((r) => setTimeout(r, 2400));
  await toReview();
  ok(dropped.defaultPrevented, 'a drop inside the dialog is taken by the dialog, not the browser');
  ok(/2 orders ready/.test(window.document.querySelector('#ordImpDone').innerHTML),
    'and reading it again gives the same rows');

  const form = window.document.querySelector('#modalForm');
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  ok(posted.some((p) => p.url === '/api/import-files') && !posted.some((p) => p.url === '/api/import'), 'a missing archive blocks order creation even when the server says HTTP 200');
  ok(form.isConnected && /no orders were imported/i.test(window.document.body.textContent), 'failure is visible and the form remains for retry');
  posted.length = 0;
  refuseArchive = false;
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  const copy = posted.find((p) => p.url === '/api/import-files');
  ok(!!copy && copy.body.get('file') === file, 'the original browser File is sent to the archive');
  ok(posted.findIndex((p) => p.url === '/api/import-files') < posted.findIndex((p) => p.url === '/api/import'), 'archive succeeds before orders are created');
  const call = posted.find((p) => p.url === '/api/import');
  ok(!!call, 'pressing Import posts the rows to /api/import');
  let body = {};
  try {
    body = JSON.parse(call.body);
  } catch {
    body = {};
  }
  ok(Array.isArray(body.rows) && body.rows.length === 2, 'two rows in the request', String(body.rows && body.rows.length));
  ok(body.rows && body.rows[0].customer === 'Sunrise Solar Pvt Ltd', 'and they are the rows the file held');
  ok(body.rows && body.rows[0].po_date === '2026-11-01', 'with the date already a date, not a serial');
}

console.log('\nthe import dialog is drawn the way the shop drew it');
{
  window.importModal();
  await new Promise((r) => setTimeout(r, 60));
  const d = window.document;
  const panel = d.querySelector('#modal .modal');
  ok(!!panel, 'the dialog opens');
  ok(!!panel.querySelector('.imp-head-ico'), 'a tinted tile beside the title');
  ok(/Import orders/.test(panel.querySelector('h3').textContent), 'with the title the shop used');
  ok(/existing ones stay untouched/.test(panel.textContent), 'and the one-line promise under it');
  ok(!!panel.querySelector('.imp-box.imp-upload'), 'the dashed upload box');
  ok(/Upload PDF, Excel, or Word file/.test(panel.textContent), 'the heading on the box, in the shop\'s words');
  ok(/Drag & drop here or click to browse \(\.pdf, \.xlsx, \.docx\)/.test(panel.textContent), 'how to use it, with the formats spelled out');
  const chips = [...panel.querySelectorAll('.imp-formats i')].map((c) => c.textContent);
  ok(chips.join(' ') === 'PDF XLSX DOCX CSV', 'and the four format chips under it', chips.join(' '));
  ok(!!panel.querySelector('.imp-template') && /Download template/.test(panel.textContent), 'the template row');
  const submit = panel.querySelector('button[type="submit"]');
  ok(!!submit && submit.classList.contains('primary'), 'the import button is the accent one, as drawn');
  ok(!!submit && /Import orders/.test(submit.textContent), 'and names the action');
  ok(/encrypted, safe, and private/.test(panel.textContent), 'the privacy promise sits in the footer');
  ok(!!panel.querySelector('.modal-x'), 'and the close cross, top right');
  // The drawing, not just the words: a round document mark in the head, one
  // cream field, a quiet template row, and the mint button on the floor. A file
  // is the only way in, so the paste box that used to sit under the box is gone.
  ok(/M14 3H7a2 2 0 0 0-2 2v14/.test(panel.querySelector('.imp-head-ico').innerHTML),
    'the head mark is the document with the arrow, as drawn');
  ok(!panel.querySelector('textarea[name="csv"]') && !/Paste rows instead/.test(panel.textContent),
    'and there is no second way in: no paste box under the field');
  const cssRules = (sel) => {
    const at = css.indexOf(sel);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1);
  };
  const card = cssRules('.imp-modal {');
  ok(/padding:\s*0/.test(card) && /width:\s*min\(720px/.test(card),
    'the card is the drawing\'s: 720 wide, no padding of its own');
  ok(/width:\s*46px; height:\s*46px; border-radius:\s*50%/.test(cssRules('.imp-modal .imp-head-ico {')),
    'a round mark beside the title, sized to the two-line head');
  ok(/width:\s*68px; height:\s*68px/.test(cssRules('.imp-modal .imp-box.imp-upload .imp-ico {')),
    'a 68px round button in the middle of the field');
  ok(/\.imp-modal \.form-actions \{[^}]*border-top: 1px solid var\(--line\)/.test(css),
    'and the floor of the card is divided by a hairline');
  ok(/#c9f6da/.test(css) && /html\[data-theme="light"\] \.imp-modal \.form-actions \.btn\.accept/.test(css),
    'the light palette gets the drawing\'s mint import button');
  window.closeModal();
}

/**
 * The two questions the intake form asks, when the sheet already answers them.
 * A sheet that names its designers should not need the office to re-type them.
 */
console.log('\nmembers account for unmatched orders and the selected period');
{
  const rendered = window.eval(`(function () {
    S.dash.period = 'month'; S.dash.member = '';
    const d = { period: { label: 'This month' }, measure:'orders', total:{value:0,tons:0,kwp:0,count:10},
      bookCount:12, outsidePeriod:2, teams:[{sub:'s1',name:'Person',count:8,value:0,tons:0,kwp:0}],
      owners:[{sub:'s1',colour:0,count:8}], members:[], colours:[],
      unassignedOrders:[{id:'O9',customer:'Unmatched A'}, {id:'O10',customer:'Unmatched B'}] };
    return dashMembersPage({data:d});
  })()`);
  const test = window.document.createElement('div'); test.innerHTML = rendered;
  ok(/10 orders in this period.*12 in the order book.*2 outside this period/.test(test.textContent), 'period and book totals are distinct and explained');
  ok(/8 orders/.test(test.textContent) && /2 orders without a matched sales owner/.test(test.textContent), 'member count and unassigned count are both visible');
  ok(test.querySelectorAll('.sc-unassigned [data-act="open-order"]').length === 2, 'each unassigned order can be opened without guessing its owner');
}

console.log('\nthe intake answers survive the sheet');
{
  const rows = window.ordersFromGrid([
    ['Customer', 'Project', 'MT', 'Design Ready', 'Designer'],
    ['Sheet Solar', 'Shed', '4', 'Yes', 'Om Tale'],
    ['Later Solar', 'Ground', '2', 'No', ''],
  ]).rows;
  ok(rows.length === 2, 'both rows are read', String(rows.length));
  ok(rows[0]?.design_ready === 'yes', 'a "Yes" becomes a ready drawing', rows[0]?.design_ready);
  ok(rows[0]?.designers === 'Om Tale', 'and the designer column is kept', rows[0]?.designers);
  ok(rows[1]?.design_ready === 'no', 'a "No" becomes "has to be made"', rows[1]?.design_ready);
  ok(rows[1]?.designers === '', 'an empty designer stays empty', rows[1]?.designers);
}

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
