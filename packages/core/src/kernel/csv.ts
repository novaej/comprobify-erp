// CSV as spreadsheets save it. Excel in Spanish uses ';' between fields and ',' for decimals;
// in English ',' and '.'. A file saved as tab-delimited text is read too. The delimiter is the
// one the header line uses most.

export type Csv = { delimiter: ',' | ';' | '\t'; rows: string[][] };

export function parseCsv(text: string, unwrapped = false): Csv {
  const source = text.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const count = (mark: string) => firstLine.split(mark).length - 1;
  const delimiter: Csv['delimiter'] =
    count('\t') > count(';') && count('\t') > count(',')
      ? '\t'
      : count(';') > count(',')
        ? ';'
        : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Blank lines, which spreadsheets leave at the end, are not rows. The apostrophe toCsv puts
  // before a formula-like value comes off, so an exported file imports as it was.
  const kept = rows
    .filter((cells) => cells.some((cell) => cell.trim() !== ''))
    .map((cells) => cells.map((cell) => cell.replace(/^'(?=[=+\-@\t\r])/, '')));
  // A file opened with the wrong delimiter and saved again holds each whole line as one quoted
  // cell, tabs or semicolons inside: every row has a single cell and the header's cell holds the
  // delimiter. Read the cells' contents as the lines they are.
  const wrapped =
    !unwrapped &&
    kept.length > 0 &&
    kept.every((cells) => cells.length === 1) &&
    /[\t;,]/.test(kept[0]![0]!);
  if (wrapped) return parseCsv(kept.map((cells) => cells[0]!).join('\r\n'), true);
  return { delimiter, rows: kept };
}

// A number as typed in that spreadsheet: '2,50' with ';' files, '2.50' with ',' files. A tab file
// takes either, as it has no regional habit of its own.
export function csvDecimal(value: string, delimiter: Csv['delimiter']): string {
  const trimmed = value.trim();
  return delimiter === ',' ? trimmed : trimmed.replace(',', '.');
}

// Text a spreadsheet would run as a formula: a name typed as =HYPERLINK(…) must stay text in the
// accountant's Excel (OWASP CSV injection). Numbers such as -12,50 are left as they are.
const FORMULA_START = /^[=+\-@\t\r]/;
const NUMBER = /^[-+]?\d[\d.,]*$/;
const inert = (value: string) =>
  FORMULA_START.test(value) && !NUMBER.test(value) ? `'${value}` : value;

// A cell as spreadsheets read it: quoted when it holds the delimiter, a quote or a line break.
const cell = (raw: string, delimiter: string) => {
  const value = inert(raw);
  return value.includes(delimiter) || /["\r\n]/.test(value)
    ? `"${value.replaceAll('"', '""')}"`
    : value;
};

// The file a spreadsheet opens directly: a byte-order mark so Excel reads UTF-8, CRLF lines.
export function toCsv(rows: string[][], delimiter: Csv['delimiter']): string {
  return `\uFEFF${rows.map((row) => row.map((value) => cell(value, delimiter)).join(delimiter)).join('\r\n')}\r\n`;
}
