export type TableAlignment = 'left' | 'center' | 'right';

export interface ParsedTable {
    rows: string[][];
    aligns: TableAlignment[];
}

export interface TextSegment {
    type: 'text';
    content: string;
}

export interface TableSegment {
    type: 'table';
    table: ParsedTable;
}

export type MarkdownSegment = TextSegment | TableSegment;

/** Split a GFM table row on unescaped pipes, keeping pipes inside inline code. */
function splitTableRow(line: string): string[] {
    let content = line.trim();
    if (content.startsWith('|')) content = content.slice(1);
    if (content.endsWith('|') && !content.endsWith('\\|')) content = content.slice(0, -1);

    const cells: string[] = [];
    let current = '';
    let inCode = false;

    for (let i = 0; i < content.length; i++) {
        const char = content[i];
        if (char === '\\' && content[i + 1] === '|') {
            current += '|';
            i++;
            continue;
        }
        if (char === '`') {
            inCode = !inCode;
            current += char;
            continue;
        }
        if (char === '|' && !inCode) {
            cells.push(current.trim());
            current = '';
            continue;
        }
        current += char;
    }

    cells.push(current.trim());
    return cells;
}

function isTableDelimiterRow(cells: string[]): boolean {
    return cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell));
}

function parseTableAlignment(cell: string): TableAlignment {
    const trimmed = cell.trim();
    if (trimmed.startsWith(':') && trimmed.endsWith(':')) return 'center';
    if (trimmed.endsWith(':')) return 'right';
    return 'left';
}

/** Reduce inline Markdown in a table cell to plain text for monospace fallbacks. */
function stripInlineMarkdownForTable(text: string): string {
    return text
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/__(.+?)__/g, '$1')
        .replace(/~~(.+?)~~/g, '$1')
        .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '$1')
        .replace(/(?<!\w)_([^_]+)_(?!\w)/g, '$1')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Parse a GFM table starting at `startIndex` (header line), or return null.
 * The delimiter row is required so ordinary piped prose is never converted.
 */
export function parseTableAt(
    lines: string[],
    startIndex: number
): { table: ParsedTable; endIndex: number } | null {
    const headerLine = lines[startIndex];
    const delimiterLine = lines[startIndex + 1];
    if (!headerLine || !delimiterLine || !headerLine.includes('|')) return null;

    const headerCells = splitTableRow(headerLine);
    const delimiterCells = splitTableRow(delimiterLine);
    const isPipedHeader = headerLine.trim().startsWith('|') && headerLine.trim().endsWith('|');

    if (headerCells.length !== delimiterCells.length) return null;
    if (headerCells.length < 2 && !isPipedHeader) return null;
    if (!isTableDelimiterRow(delimiterCells)) return null;

    const aligns = delimiterCells.map(parseTableAlignment);
    const rows: string[][] = [headerCells.map(stripInlineMarkdownForTable)];
    let next = startIndex + 2;

    // A GFM table body is a run of lines that still contain a pipe.
    while (next < lines.length) {
        const candidate = lines[next];
        const candidateTrimmed = candidate.trim();
        if (!candidateTrimmed || !candidate.includes('|')) break;
        if (candidateTrimmed.startsWith('```') || /^>\s?/.test(candidate)) break;
        rows.push(splitTableRow(candidate).map(stripInlineMarkdownForTable));
        next++;
    }

    return { table: { rows, aligns }, endIndex: next };
}

/**
 * Split Markdown into text and table segments. Fenced code blocks are kept
 * inside text segments so a table-looking sample is never extracted.
 */
export function splitMarkdownTables(markdown: string): MarkdownSegment[] {
    const lines = markdown.split('\n');
    const segments: MarkdownSegment[] = [];
    let textLines: string[] = [];
    let index = 0;

    const flushText = (): void => {
        if (textLines.length === 0) return;
        const content = textLines.join('\n');
        if (content.trim()) segments.push({ type: 'text', content });
        textLines = [];
    };

    while (index < lines.length) {
        const trimmed = lines[index].trim();

        if (trimmed.startsWith('```')) {
            textLines.push(lines[index]);
            index++;
            while (index < lines.length) {
                textLines.push(lines[index]);
                if (lines[index].trim().startsWith('```')) {
                    index++;
                    break;
                }
                index++;
            }
            continue;
        }

        const parsed = parseTableAt(lines, index);
        if (parsed) {
            flushText();
            segments.push({ type: 'table', table: parsed.table });
            index = parsed.endIndex;
            continue;
        }

        textLines.push(lines[index]);
        index++;
    }

    flushText();
    return segments;
}

// CJK, full-width and emoji glyphs occupy two monospace columns in Telegram.
const WIDE_CHAR_RE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{2600}-\u{27bf}]/u;

function visualWidth(text: string): number {
    let width = 0;
    for (const char of text) {
        const codePoint = char.codePointAt(0) ?? 0;
        if (codePoint === 0x200d || codePoint === 0xfe0f || (codePoint >= 0x0300 && codePoint <= 0x036f)) {
            continue;
        }
        width += WIDE_CHAR_RE.test(char) ? 2 : 1;
    }
    return width;
}

function padTableCell(text: string, width: number, align: TableAlignment): string {
    const padding = Math.max(0, width - visualWidth(text));
    if (align === 'right') return ' '.repeat(padding) + text;
    if (align === 'center') {
        const left = Math.floor(padding / 2);
        return ' '.repeat(left) + text + ' '.repeat(padding - left);
    }
    return text + ' '.repeat(padding);
}

/** Fixed-width rendering, used when rich messages are unavailable. */
export function buildAlignedTableText(table: ParsedTable): string {
    const { rows, aligns } = table;
    const columnCount = Math.max(1, ...rows.map((row) => row.length));
    const normalizedRows = rows.map((row) =>
        Array.from({ length: columnCount }, (_, index) => row[index] ?? '')
    );
    const columnWidths = Array.from({ length: columnCount }, (_, index) =>
        Math.max(1, ...normalizedRows.map((row) => visualWidth(row[index])))
    );

    const formatRow = (row: string[]): string =>
        row
            .map((cell, index) => padTableCell(cell, columnWidths[index], aligns[index] ?? 'left'))
            .join(' | ');
    const divider = columnWidths.map((width) => '-'.repeat(width)).join('-|-');
    const formattedRows = normalizedRows.map(formatRow);

    if (formattedRows.length <= 1) return formattedRows.join('\n');
    return [formattedRows[0], divider, ...formattedRows.slice(1)].join('\n');
}

/** Telegram's native bordered table block. */
export function toNativeTableBlock(table: ParsedTable) {
    const { rows, aligns } = table;
    const columnCount = Math.max(1, ...rows.map((row) => row.length));
    const cells = rows.map((row, rowIndex) =>
        Array.from({ length: columnCount }, (_, columnIndex) => ({
            text: row[columnIndex] ?? '',
            ...(rowIndex === 0 ? { is_header: true as const } : {}),
            align: aligns[columnIndex] ?? 'left',
            valign: 'top' as const,
        }))
    );

    return { type: 'table' as const, cells, is_bordered: true as const };
}
