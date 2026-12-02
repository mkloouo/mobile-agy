import { describe, it, expect } from 'vitest';
import {
    buildAlignedTableText,
    parseTableAt,
    splitMarkdownTables,
    toNativeTableBlock,
} from '../src/utils/telegramTables';

const TABLE = [
    '| Service | Port |',
    '| --- | ---: |',
    '| API | 3000 |',
    '| Web | 8080 |',
];

describe('telegramTables', () => {
    describe('parseTableAt', () => {
        it('parses header, alignment and body rows', () => {
            const parsed = parseTableAt(TABLE, 0);

            expect(parsed).not.toBeNull();
            expect(parsed!.table.aligns).toEqual(['left', 'right']);
            expect(parsed!.table.rows).toEqual([
                ['Service', 'Port'],
                ['API', '3000'],
                ['Web', '8080'],
            ]);
            expect(parsed!.endIndex).toBe(TABLE.length);
        });

        it('does not treat ordinary piped prose as a table', () => {
            expect(parseTableAt(['a | b is just text'], 0)).toBeNull();
            expect(parseTableAt(['Name | Age', 'not a delimiter'], 0)).toBeNull();
        });
    });

    describe('splitMarkdownTables', () => {
        it('separates surrounding text from the table', () => {
            const md = ['Avant', '', ...TABLE, '', 'Après'].join('\n');
            const segments = splitMarkdownTables(md);

            expect(segments.map((segment) => segment.type)).toEqual(['text', 'table', 'text']);
            expect(segments[0]).toEqual({ type: 'text', content: 'Avant\n' });
            expect(segments[2]).toEqual({ type: 'text', content: '\nAprès' });
        });

        it('keeps tables inside fenced code blocks as text', () => {
            const md = ['```md', ...TABLE, '```'].join('\n');
            const segments = splitMarkdownTables(md);

            expect(segments).toHaveLength(1);
            expect(segments[0].type).toBe('text');
        });
    });

    describe('buildAlignedTableText', () => {
        it('aligns columns according to the delimiter row', () => {
            const parsed = parseTableAt(TABLE, 0)!;
            const text = buildAlignedTableText(parsed.table);

            expect(text).toContain('Service | Port');
            expect(text).toContain('API     | 3000');
            expect(text).toContain('Web     | 8080');
            expect(text.split('\n')[1]).toContain('-|-');
        });
    });

    describe('toNativeTableBlock', () => {
        it('builds a bordered rich table with header and alignment', () => {
            const parsed = parseTableAt(TABLE, 0)!;
            const block = toNativeTableBlock(parsed.table);

            expect(block.type).toBe('table');
            expect(block.is_bordered).toBe(true);
            expect(block.cells[0]).toEqual([
                { text: 'Service', is_header: true, align: 'left', valign: 'top' },
                { text: 'Port', is_header: true, align: 'right', valign: 'top' },
            ]);
            expect(block.cells[1]).toEqual([
                { text: 'API', align: 'left', valign: 'top' },
                { text: '3000', align: 'right', valign: 'top' },
            ]);
        });
    });
});
