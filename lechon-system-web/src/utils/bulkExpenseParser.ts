export interface ParsedExpenseLine {
  expenseDate?: string;
  itemDescription: string;
  quantity: number;
  unit: string;
  totalCost: number | null;
}

export interface ParsedExpensePaste {
  rows: ParsedExpenseLine[];
  detectedReceiptTotal: number | null;
  lineCountMismatch: { items: number; amounts: number } | null;
}

const amountPattern = /^(?:₱\s*|PHP\s*)?(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)$/i;
const datePrefix = /^(\d{4}-\d{2}-\d{2})\s+/;
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const units = /^(kg|kgs|g|grams?|bags?|pcs?|packs?|box(?:es)?|trays?|sacks?|bottles?|l|liters?|litres?|tubs?|bilaos?|heads?)\s+/i;
const summary = /^(?:(grand|receipt|sub)\s*)?total(?=\s|[:|,\t]|$)\s*[:|,\t]?\s*(.*)$/i;
const headerCell = /^(?:date|expense date|qty|quantity|unit|item|items|description|item\s*\/\s*description|total|amount|total cost|total amount)(?:\s*\(₱\))?$/i;

function nonEmptyLines(text: string) {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function parseExpenseAmount(text: string): number | null {
  const match = amountPattern.exec(text.trim());
  if (!match) return null;
  const amount = Number(match[1].replaceAll(",", ""));
  return Number.isFinite(amount) ? amount : null;
}

function parseDescription(value: string): Omit<ParsedExpenseLine, "totalCost"> {
  const explicitDate = datePrefix.exec(value);
  const description = explicitDate ? value.slice(explicitDate[0].length) : value;
  const leadingQty = /^(\d+(?:\.\d+)?)\s+(.+)$/.exec(description);
  const name = leadingQty?.[2] ?? description;
  const leadingUnit = leadingQty ? units.exec(name) : null;
  return {
    expenseDate: explicitDate?.[1],
    itemDescription: leadingUnit ? name.slice(leadingUnit[0].length) : name,
    quantity: leadingQty ? Number(leadingQty[1]) : 1,
    unit: leadingUnit?.[1].toLowerCase() ?? "pcs",
  };
}

function parseCsv(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '"' && quoted && line[index + 1] === '"') {
      field += '"';
      index++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      fields.push(field.trim());
      field = "";
    } else {
      field += char;
    }
  }
  fields.push(field.trim());
  return fields;
}

function parseFields(fields: string[]): ParsedExpenseLine {
  const expenseDate = dateOnly.test(fields[0]) ? fields.shift() : undefined;
  const hasQtyAndUnit = fields.length >= 4 && (fields[0] === "" || /^-?\d+(?:\.\d+)?$/.test(fields[0]));
  const description = hasQtyAndUnit ? fields[2] : fields[0];
  const parsed = parseDescription(description ?? "");
  return {
    ...parsed,
    expenseDate: expenseDate ?? parsed.expenseDate,
    quantity: hasQtyAndUnit && fields[0] ? Number(fields[0]) : parsed.quantity,
    unit: hasQtyAndUnit && fields[1] ? fields[1] : parsed.unit,
    itemDescription: hasQtyAndUnit ? (description ?? "") : parsed.itemDescription,
    totalCost: parseExpenseAmount(fields.slice(hasQtyAndUnit ? 3 : 1).join(",")),
  };
}

export function parseSmartExpensePaste(text: string): ParsedExpensePaste {
  const rows: ParsedExpenseLine[] = [];
  let detectedReceiptTotal: number | null = null;
  for (const sourceLine of text.split(/\r?\n/)) {
    const line = sourceLine.trim();
    if (!line || /^```/.test(line)) continue;
    const summaryLine = summary.exec(line);
    if (summaryLine) {
      if (summaryLine[1]?.toLowerCase() !== "sub") {
        detectedReceiptTotal = parseExpenseAmount(summaryLine[2]) ?? detectedReceiptTotal;
      }
      continue;
    }

    const pipeLine = line.startsWith("|") && line.endsWith("|") ? line.slice(1, -1) : line;
    const delimited = sourceLine.includes("\t") || line.includes("|");
    const fields = sourceLine.includes("\t")
      ? sourceLine.split("\t").map((field) => field.trim())
      : line.includes("|") ? pipeLine.split("|").map((field) => field.trim()) : parseCsv(line);
    if (fields.length > 1 && fields.every((field) => headerCell.test(field))) continue;
    if (line.includes("|") && fields.every((field) => /^:?-{2,}:?$/.test(field))) continue;
    const looseThousands = fields.length === 2 && /\s(?:₱\s*|PHP\s*)?\d{1,3},\d{3}(?:\.\d{1,2})?$/i.test(line);
    if (delimited || (fields.length > 1 && !looseThousands)) {
      rows.push(parseFields(fields));
      continue;
    }

    const match = /^(.+?)\s+(?:[-–—]\s+)?((?:₱\s*|PHP\s*)?-?[\d,]+(?:\.\d{1,2})?)$/i.exec(line);
    rows.push({ ...parseDescription(match?.[1] ?? line), totalCost: match ? parseExpenseAmount(match[2]) : null });
  }
  return { rows, detectedReceiptTotal, lineCountMismatch: null };
}

export function parseTwoColumnExpensePaste(descriptions: string, amounts: string): ParsedExpensePaste {
  const items = nonEmptyLines(descriptions);
  const totals = nonEmptyLines(amounts);
  return {
    rows: Array.from({ length: Math.max(items.length, totals.length) }, (_, index) => ({
      ...parseDescription(items[index] ?? ""),
      totalCost: parseExpenseAmount(totals[index] ?? ""),
    })),
    detectedReceiptTotal: null,
    lineCountMismatch: items.length === totals.length ? null : { items: items.length, amounts: totals.length },
  };
}
