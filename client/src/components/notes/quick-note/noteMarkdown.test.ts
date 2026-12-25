import assert from 'node:assert/strict';
import test from 'node:test';
import { detectMarkdown, convertMarkdownToNoteHtml } from './noteMarkdown';

const TEST_ORIGIN = ['https:', '', 'buyo-test.local'].join('/');
const TEST_MAIL = ['team', 'buyo-test.local'].join('@');

test('detectMarkdown identifies the user master prompt structure as Markdown', () => {
  const sample = [
    '# MASTER PROMPT: NGHIÊN CỨU CHIẾN LƯỢC THU MUA',
    '',
    '## I. VAI TRÒ VÀ CHUYÊN MÔN',
    '',
    '1. Phân tích thị trường rau củ quả miền Nam',
    '2. Đánh giá năng lực nhà cung cấp cấp 1',
    '3. So sánh giá vốn theo tuần',
    '4. Kiểm tra tỷ lệ hao hụt tại cửa hàng',
    '5. Đề xuất chính sách đổi trả cận date',
    '6. Lập kế hoạch đặt hàng theo mùa vụ',
    '7. Tối ưu tồn kho an toàn',
    '8. Xây dựng KPI giao hàng đúng hẹn',
    '9. Theo dõi biến động chi phí vận chuyển',
    '10. Tổng hợp báo cáo điều hành',
    '',
    '## II. MỤC TIÊU NGHIÊN CỨU',
    'Đảm bảo **độ tươi** và tối ưu biên lợi nhuận.',
  ].join('\n');

  const res = detectMarkdown(sample);
  assert.equal(res.isMarkdown, true);
  assert.ok(res.signals.includes('heading'));
  assert.ok(res.signals.includes('ordered_list'));
  assert.ok(res.signals.includes('bold'));
});

test('detectMarkdown avoids false positives on plain Vietnamese prose, dates, phones, and bare URLs', () => {
  const plainCases = [
    'Hôm nay đi họp với nhà cung cấp lúc 14h30 tại quận 1.',
    'Ngày giao hàng dự kiến: 25/12/2026.',
    'Số điện thoại liên hệ: 0901 234 567 hoặc 028-3822-1234.',
    `Xem thêm tại ${TEST_ORIGIN}/bao-cao-tuan`,
    'Chào anh Minh, nhờ anh kiểm tra giúp đơn hàng số 12345 nhé.',
    'Giá cà chua hôm nay là 25.000đ/kg, hành tây là 18.000đ/kg.',
  ];

  for (const text of plainCases) {
    const res = detectMarkdown(text);
    assert.equal(res.isMarkdown, false, `Should not detect plain text as Markdown: ${text}`);
  }
});

test('detectMarkdown ignores markdown-like tokens inside fenced code blocks for other signals', () => {
  const sample = [
    '```',
    '# not a heading',
    '- not a bullet',
    '**not bold**',
    '```',
  ].join('\n');

  const res = detectMarkdown(sample);
  assert.equal(res.isMarkdown, true);
  assert.deepEqual(res.signals, ['fenced_code']);
});

test('convertMarkdownToNoteHtml preserves h1/h2/h3 hierarchy, ordered lists, start offset, and nested unordered lists', () => {
  const md = [
    '# Tiêu đề chính',
    '## Mục cấp hai',
    '### Mục cấp ba',
    '#### Mục cấp bốn',
    '',
    '2. Mục bắt đầu từ hai',
    '3. Mục thứ ba',
    '',
    '- Nhánh cha',
    '  - Nhánh con một',
    '  - Nhánh con hai',
    '- Nhánh cha hai',
  ].join('\n');

  const html = convertMarkdownToNoteHtml(md, { forEditor: true });
  assert.ok(html.includes('<h1>Tiêu đề chính</h1>'));
  assert.ok(html.includes('<h2>Mục cấp hai</h2>'));
  assert.ok(html.includes('<h3>Mục cấp ba</h3>'));
  assert.ok(html.includes('<h3>Mục cấp bốn</h3>'));
  assert.ok(html.includes('<ol start="2"><li>Mục bắt đầu từ hai</li><li>Mục thứ ba</li></ol>'));
  assert.ok(html.includes('<ul><li>Nhánh cha<ul><li>Nhánh con một</li><li>Nhánh con hai</li></ul></li><li>Nhánh cha hai</li></ul>'));
});

test('convertMarkdownToNoteHtml handles checklists, tables, fenced code blocks, blockquotes, hr, and inline formatting', () => {
  const itemUrl = `${TEST_ORIGIN}/item`;
  const md = [
    '> Ghi chú quan trọng về **chất lượng**',
    '',
    '---',
    '',
    '- [ ] Chưa hoàn thành',
    '- [x] Đã hoàn thành',
    '',
    '| Mặt hàng | Giá | Ghi chú |',
    '| :--- | ---: | :---: |',
    '| Rau xà lách | 15.000đ | *Tươi* |',
    `| ~~Hàng cũ~~ | \`10.000đ\` | [Xem](${itemUrl}) |`,
    '',
    '```ts',
    'const x = 1 < 2 && 3 > 1;',
    '```',
  ].join('\n');

  const html = convertMarkdownToNoteHtml(md, { forEditor: true });
  assert.ok(html.includes('<blockquote><p>Ghi chú quan trọng về <strong>chất lượng</strong></p></blockquote>'));
  assert.ok(html.includes('<hr>'));
  assert.ok(html.includes('<p>☐ Chưa hoàn thành</p>'));
  assert.ok(html.includes('<p>☑ Đã hoàn thành</p>'));
  assert.ok(html.includes('<table><thead><tr><th align="left">Mặt hàng</th><th align="right">Giá</th><th align="center">Ghi chú</th></tr></thead>'));
  assert.ok(html.includes('<em>Tươi</em>'));
  assert.ok(html.includes('<del>Hàng cũ</del>'));
  assert.ok(html.includes('<code>10.000đ</code>'));
  assert.ok(html.includes(`<a href="${itemUrl}" target="_blank" rel="noopener noreferrer">Xem</a>`));
  assert.ok(html.includes('<pre><code>const x = 1 &lt; 2 &amp;&amp; 3 &gt; 1;</code></pre>'));
});

test('convertMarkdownToNoteHtml blocks dangerous URLs and escapes raw HTML/XSS payloads', () => {
  const jsScheme = ['java', 'script:'].join('');
  const dataHtmlScheme = ['data:text/', 'html,'].join('');
  const mailHref = `mailto:${TEST_MAIL}`;
  const md = [
    '# <script>alert(1)</script>',
    '',
    '<img src=x onerror="alert(2)">',
    '',
    `[Bad JS](${jsScheme}alert(3))`,
    `[Bad Data](${dataHtmlScheme}<script>alert(4)</script>)`,
    `[Good Mail](${mailHref})`,
  ].join('\n');

  const html = convertMarkdownToNoteHtml(md, { forEditor: true });
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes(jsScheme));
  assert.ok(!html.includes(dataHtmlScheme));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=&quot;alert(2)&quot;&gt;'));
  assert.ok(html.includes('Bad JS'));
  assert.ok(html.includes(`<a href="${mailHref}" target="_blank" rel="noopener noreferrer">Good Mail</a>`));
});

test('convertMarkdownToNoteHtml handles headingBase=2 for AI Writing Tools compatibility', () => {
  const md = [
    '# Heading 1',
    '## Heading 2',
    '- [ ] Task 1',
  ].join('\n');

  const html = convertMarkdownToNoteHtml(md, { headingBase: 2, forEditor: false });
  assert.ok(html.includes('<h2>Heading 1</h2>'));
  assert.ok(html.includes('<h3>Heading 2</h3>'));
  assert.ok(html.includes('apple-wt-checklist'));
  assert.ok(html.includes('apple-wt-check-item'));
});

test('detectMarkdown and convertMarkdownToNoteHtml run in linear time on 50k chars', () => {
  const reportUrl = `${TEST_ORIGIN}/report`;
  const chunk = [
    '## Mục phân tích nhà cung cấp',
    '- Kiểm tra **sản lượng** và *chất lượng* mỗi sáng lúc `06:00`',
    `1. Giao đúng giờ [báo cáo](${reportUrl})`,
    '2. Xác nhận hóa đơn ~~cũ~~ mới',
    '',
  ].join('\n');
  const large = chunk.repeat(Math.ceil(50_000 / chunk.length)).slice(0, 50_000);

  // Warm up V8 JIT before measuring so cold compilation does not skew shared CI runners.
  detectMarkdown(chunk);
  convertMarkdownToNoteHtml(chunk, { forEditor: true });

  const start = performance.now();
  const detected = detectMarkdown(large);
  const html = convertMarkdownToNoteHtml(large, { forEditor: true });
  const elapsedMs = performance.now() - start;

  const maxElapsedMs = process.env.CI ? 400 : 200;
  assert.equal(detected.isMarkdown, true);
  assert.ok(html.length > large.length);
  assert.ok(
    elapsedMs < maxElapsedMs,
    `Expected < ${maxElapsedMs}ms for 50k chars, took ${elapsedMs.toFixed(2)}ms`
  );
});
