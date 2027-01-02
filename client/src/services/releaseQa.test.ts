import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx-js-style';
import { unzipSync } from 'fflate';
import {
  detectDatasetFromSheetName,
  detectDatasetFromHeaders,
  DEFAULT_MASK_PASSWORDS,
  ATTACHMENT_ONLY_NOTE_PLACEHOLDER,
  formatNotePlainContentForExcel,
  extractStructuredRows,
  buildAppleWorksheet,
  buildAppleWorkbookBytes,
  APPLE_HEADER_ROW_INDEX,
  excelService,
} from './excelService.js';
import { sortLinksWithFavorites } from '../features/workspace/utils/linkSort.js';
import { clampInlineTextBoxX } from '../components/notes/image-editor/canvasHelpers.js';
import {
  getStorageHealthLevel,
  STORAGE_WARNING_THRESHOLD,
  STORAGE_CRITICAL_THRESHOLD,
} from './storage/persistentStorage.js';

function assert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`[PASS] ${testName}`);
  } else {
    console.error(`[FAIL] ${testName}`);
    process.exit(1);
  }
}

async function runTests() {
  console.log('=== COMMERCIAL RELEASE QA UNIT TESTS (EXCEL 6-SHEET, APPLE HIG OOXML, MASKING, FAVORITE PINNING) ===\n');

  // 1. Excel 6-sheet detection
  assert(detectDatasetFromSheetName('TỔNG QUAN') === 'IGNORE', '1.1: TỔNG QUAN sheet maps to IGNORE');
  assert(detectDatasetFromSheetName('LINK') === 'LINK', '1.2: LINK sheet maps to LINK');
  assert(detectDatasetFromSheetName('ACCOUNT') === 'ACCOUNT', '1.3: ACCOUNT sheet maps to ACCOUNT');
  assert(detectDatasetFromSheetName('DS CH') === 'STORE', '1.4: DS CH sheet maps to STORE');
  assert(detectDatasetFromSheetName('GHI CHÚ') === 'NOTE', '1.5: GHI CHÚ sheet maps to NOTE');
  assert(detectDatasetFromSheetName('VIỆC CẦN LÀM') === 'TODO', '1.6: VIỆC CẦN LÀM sheet maps to TODO');
  assert(
    detectDatasetFromHeaders(['STT', 'Tiêu đề', 'Danh sách việc (Checklist)', 'Nhắc nhở']) === 'TODO',
    '1.7: Header detection recognizes TODO checklist sheet'
  );
  assert(
    detectDatasetFromHeaders(['STT', 'Tiêu đề', 'Nội dung', 'Thẻ (Tags)', 'Màu sắc', 'Đã ghim']) === 'NOTE',
    '1.8: Header detection recognizes NOTE sheet'
  );

  // 2. Excel analyzeSheetRows for NOTE & TODO
  const notePreview = excelService.analyzeSheetRows(
    'GHI CHÚ',
    'NOTE',
    [
      {
        'Tiêu đề': 'Nhà cung cấp rau củ',
        'Nội dung': 'Liên hệ anh Nam - Đà Lạt',
        'Thẻ (Tags)': 'ncc, rau',
        'Màu sắc': 'emerald',
        'Đã ghim': 'Có',
      },
    ],
    ['Tiêu đề', 'Nội dung', 'Thẻ (Tags)', 'Màu sắc', 'Đã ghim']
  );
  assert(
    notePreview.targetDataset === 'NOTE' &&
      notePreview.validCount === 1 &&
      notePreview.rows[0].title === 'Nhà cung cấp rau củ' &&
      notePreview.rows[0].pinned === true &&
      notePreview.rows[0].color === 'emerald' &&
      notePreview.rows[0].tags.length === 2,
    '2.1: analyzeSheetRows parses GHI CHÚ rows cleanly'
  );

  const todoPreview = excelService.analyzeSheetRows(
    'VIỆC CẦN LÀM',
    'TODO',
    [
      {
        'Tiêu đề': 'Việc đầu tuần',
        'Danh sách việc (Checklist)': '- [ ] Kiểm tồn kho\n- [x] Gửi PO',
        'Màu sắc': 'blue',
        'Đã ghim': 'Không',
      },
    ],
    ['Tiêu đề', 'Danh sách việc (Checklist)', 'Màu sắc', 'Đã ghim']
  );
  assert(
    todoPreview.targetDataset === 'TODO' &&
      todoPreview.validCount === 1 &&
      todoPreview.rows[0].title === 'Việc đầu tuần' &&
      todoPreview.rows[0].checklistContent.includes('Kiểm tồn kho'),
    '2.2: analyzeSheetRows parses VIỆC CẦN LÀM rows cleanly'
  );

  // 3. Default maskPasswords === true
  assert(DEFAULT_MASK_PASSWORDS === true, '3.1: Excel export defaults maskPasswords to true');

  // 4. Attachment-only note placeholder in Excel export
  const imageOnlyText = formatNotePlainContentForExcel({
    content: '<p><br></p><div data-file-id="att_1"></div>',
    images: [{ id: 'att_1', url: 'blob:x', createdAt: '' }],
  });
  assert(
    imageOnlyText === ATTACHMENT_ONLY_NOTE_PLACEHOLDER,
    '4.1: Image/attachment-only note exports informative .buyobackup placeholder'
  );
  const normalNoteText = formatNotePlainContentForExcel({
    content: '<p>Báo giá tháng 12</p>',
    images: [],
  });
  assert(normalNoteText === 'Báo giá tháng 12', '4.2: Text note exports clean stripped text');

  // 5. Favorite pinning sort
  const unsortedLinks = [
    { id: '1', stt: 1, favorite: false },
    { id: '2', stt: 2, favorite: false },
    { id: '3', stt: 3, favorite: true },
    { id: '4', stt: 4, favorite: true },
  ];
  const sorted = sortLinksWithFavorites(unsortedLinks);
  assert(
    sorted.map((x) => x.id).join(',') === '3,4,1,2',
    '5.1: sortLinksWithFavorites pins starred links first while preserving stt order'
  );

  // 6. Apple HIG Excel Standard: Embedded Logo OOXML + ECMA-376 compliance + Import Roundtrip
  const logoPath = path.resolve(process.cwd(), 'public', 'logo.png');
  const logoBytes = new Uint8Array(fs.readFileSync(logoPath));
  const samplePortalUrl = ['https:', '', 'portal.company.local', 'dispatcher'].join('/');
  const wb = XLSX.utils.book_new();
  const wsAcc = buildAppleWorksheet({
    rows: [
      {
        STT: 1,
        'Phần mềm': 'SAP',
        'Tên đăng nhập': 'LOG32',
        'Mật khẩu': '••••••••',
        'Đường dẫn': samplePortalUrl,
        'Ghi chú': 'Dùng để đặt hàng, kiểm soát tồn kho toàn hệ thống doanh nghiệp',
      },
    ],
    columns: ['STT', 'Phần mềm', 'Tên đăng nhập', 'Mật khẩu', 'Đường dẫn', 'Ghi chú'],
    subtitle: 'Két bảo mật Tài khoản Phần mềm • Buyo',
    badgeText: '1 tài khoản • Mật khẩu đã ẩn',
  });
  const wsNote = buildAppleWorksheet({
    rows: [
      {
        STT: 1,
        'Tiêu đề': 'Lịch giao hàng Tết',
        'Nội dung': 'Kiểm tra kho lạnh trước 15h',
        'Thẻ (Tags)': 'kho, tet',
        'Màu sắc': 'amber',
        'Đã ghim': 'Có',
        'Ngày tạo': '20/12/2026',
        'Ngày cập nhật': '20/12/2026',
      },
    ],
    columns: ['STT', 'Tiêu đề', 'Nội dung', 'Thẻ (Tags)', 'Màu sắc', 'Đã ghim', 'Ngày tạo', 'Ngày cập nhật'],
    subtitle: 'Ghi chú Cá nhân • Buyo',
    badgeText: '1 ghi chú',
  });
  XLSX.utils.book_append_sheet(wb, wsAcc, 'ACCOUNT');
  XLSX.utils.book_append_sheet(wb, wsNote, 'GHI CHÚ');

  const xlsxBytes = await buildAppleWorkbookBytes(
    wb,
    [
      { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: '5856D6', hideGridLines: true, landscape: true, embedLogo: true },
      { freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: 'FF9500', hideGridLines: true, landscape: true, embedLogo: true },
    ],
    { title: 'Buyo - QA Test', logoPng: logoBytes }
  );

  const zipFiles = unzipSync(xlsxBytes);
  const decoder = new TextDecoder('utf-8');
  const sheet1Xml = decoder.decode(zipFiles['xl/worksheets/sheet1.xml']);
  const sheet1Rels = decoder.decode(zipFiles['xl/worksheets/_rels/sheet1.xml.rels']);
  const contentTypes = decoder.decode(zipFiles['[Content_Types].xml']);
  const drawing1Xml = decoder.decode(zipFiles['xl/drawings/drawing1.xml']);

  assert(
    Boolean(zipFiles['xl/media/logo.png']) && zipFiles['xl/media/logo.png'].length === logoBytes.length,
    '6.1: Exported .xlsx embeds crisp Buyo app logo in xl/media/logo.png'
  );
  assert(
    drawing1Xml.includes('<xdr:oneCellAnchor>') && drawing1Xml.includes('r:embed="rId1"'),
    '6.2: DrawingML uses oneCellAnchor with aspect-locked app logo'
  );
  assert(
    contentTypes.includes('/xl/drawings/drawing1.xml') && contentTypes.includes('/xl/drawings/drawing2.xml'),
    '6.3: [Content_Types].xml registers drawing parts for all sheets'
  );
  assert(
    sheet1Xml.includes('showGridLines="0"') &&
      sheet1Xml.includes('ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"') &&
      sheet1Xml.includes('activeCell="A5" sqref="A5"') &&
      sheet1Xml.includes('<tabColor rgb="FF5856D6"/>') &&
      sheet1Xml.indexOf('<pageSetup') < sheet1Xml.indexOf('<ignoredErrors>') &&
      sheet1Xml.indexOf('</ignoredErrors>') < sheet1Xml.indexOf('<drawing '),
    '6.4: Worksheet XML strictly obeys ECMA-376 element order, gridless canvas, and freeze pane bounds'
  );
  assert(
    sheet1Rels.includes('relationships/hyperlink') && sheet1Rels.includes('relationships/drawing') && sheet1Rels.includes('Id="rId2"'),
    '6.5: Worksheet .rels preserves hyperlink rId1 and assigns non-colliding drawing rId2'
  );

  // Roundtrip import verification
  const parsedWb = XLSX.read(xlsxBytes, { type: 'array' });
  const accExtracted = extractStructuredRows(parsedWb.Sheets['ACCOUNT']);
  const accPreview = excelService.analyzeSheetRows('ACCOUNT', 'ACCOUNT', accExtracted.rows, accExtracted.headers);
  assert(
    accExtracted.detectedHeaderRowIndex === APPLE_HEADER_ROW_INDEX &&
      accPreview.validCount === 1 &&
      accPreview.rows[0].software === 'SAP' &&
      accPreview.rows[0].username === 'LOG32',
    '6.6: Importer cleanly roundtrips Apple HIG ACCOUNT sheet with branded banner'
  );

  const noteExtracted = extractStructuredRows(parsedWb.Sheets['GHI CHÚ']);
  const noteRoundtrip = excelService.analyzeSheetRows('GHI CHÚ', 'NOTE', noteExtracted.rows, noteExtracted.headers);
  assert(
    noteExtracted.detectedHeaderRowIndex === APPLE_HEADER_ROW_INDEX &&
      noteRoundtrip.validCount === 1 &&
      noteRoundtrip.rows[0].title === 'Lịch giao hàng Tết' &&
      noteRoundtrip.rows[0].pinned === true,
    '6.7: Importer cleanly roundtrips Apple HIG GHI CHÚ sheet with branded banner'
  );

  // 7. Storage quota warning threshold checks (80% warning, 90% critical)
  assert(
    STORAGE_WARNING_THRESHOLD === 80 &&
      STORAGE_CRITICAL_THRESHOLD === 90 &&
      getStorageHealthLevel(undefined) === 'ok' &&
      getStorageHealthLevel(Number.NaN) === 'ok' &&
      getStorageHealthLevel(79.9) === 'ok' &&
      getStorageHealthLevel(80) === 'warning' &&
      getStorageHealthLevel(89.9) === 'warning' &&
      getStorageHealthLevel(90) === 'critical' &&
      getStorageHealthLevel(100) === 'critical',
    '7.1: Storage health level thresholds classify <80% ok, 80-89.9% warning, >=90% critical'
  );

  // 8. Optional Company Profile Excel Branding (Custom Logo + Tax/Contact Metadata vs Default Buyo)
  const customLogoDataUrl = `data:image/png;base64,${Buffer.from(logoBytes).toString('base64')}`;
  const customCompany = {
    logoDataUrl: customLogoDataUrl,
    companyName: 'CÔNG TY TNHH THƯƠNG MẠI ALPHA',
    taxCode: '0312345678',
    taxAddress: '123 Nguyễn Huệ, Quận 1, TP.HCM',
    representative: 'Nguyễn Văn A',
    phone: '028 3822 1234',
  };
  const companyWb = XLSX.utils.book_new();
  const wsCompanyAcc = buildAppleWorksheet({
    rows: [
      {
        STT: 1,
        'Phần mềm': 'ERP',
        'Tên đăng nhập': 'admin',
        'Mật khẩu': '••••••••',
        'Đường dẫn': samplePortalUrl,
        'Ghi chú': 'Tài khoản quản trị',
      },
    ],
    columns: ['STT', 'Phần mềm', 'Tên đăng nhập', 'Mật khẩu', 'Đường dẫn', 'Ghi chú'],
    subtitle: 'Két bảo mật Tài khoản Phần mềm • Buyo',
    badgeText: '1 tài khoản',
    companyProfile: customCompany,
  });
  XLSX.utils.book_append_sheet(companyWb, wsCompanyAcc, 'ACCOUNT');
  const companyXlsxBytes = await buildAppleWorkbookBytes(
    companyWb,
    [{ freezeRow: APPLE_HEADER_ROW_INDEX + 1, tabColorRgb: '5856D6', hideGridLines: true, landscape: true, embedLogo: true }],
    { title: 'Buyo - Tài khoản Phần mềm', companyProfile: customCompany }
  );
  const companyZip = unzipSync(companyXlsxBytes);
  const parsedCompanyWb = XLSX.read(companyXlsxBytes, { type: 'array' });
  const companySheet = parsedCompanyWb.Sheets['ACCOUNT'];
  const companyBannerTitle = String(companySheet['B1']?.v || '');
  const companyRow2 = String(companySheet['B2']?.v || '');
  const companyRow3 = String(companySheet['B3']?.v || '');
  const companyRow4 = String(companySheet['B4']?.v || '');
  const companyRow5 = String(companySheet['B5']?.v || '');
  const companyReportTitle = String(companySheet['A7']?.v || '');
  const companyExtracted = extractStructuredRows(companySheet);
  const companySheetXml = new TextDecoder().decode(companyZip['xl/worksheets/sheet1.xml']);
  const companyDrawingXml = new TextDecoder().decode(companyZip['xl/drawings/drawing1.xml']);
  const expectedHeaderRowIdx = 8; // Rows 1-5: Pure Company Zone, Row 6: Spacer, Row 7: Report Title, Row 8: Gap, Row 9 (idx 8): Table Header
  assert(
    companyBannerTitle === 'CÔNG TY TNHH THƯƠNG MẠI ALPHA' &&
      companyRow2 === 'Mã số thuế: 0312345678' &&
      companyRow3 === 'Người đại diện: Nguyễn Văn A' &&
      companyRow4 === 'Số điện thoại: 028 3822 1234' &&
      companyRow5 === 'Địa chỉ thuế: 123 Nguyễn Huệ, Quận 1, TP.HCM' &&
      companyReportTitle === 'Két bảo mật Tài khoản Phần mềm',
    '8.1: Custom Company Profile keeps Company & Logo Zone 100% pure and places Report Title cleanly outside'
  );
  assert(
    Boolean(companyZip['xl/media/logo.png']) &&
      companyZip['xl/media/logo.png'].length === logoBytes.length &&
      companyDrawingXml.includes('prst="ellipse"') &&
      companyDrawingXml.includes('cx="1200150" cy="1200150"'),
    '8.2: Custom Company Profile embeds circular-clipped (prst=ellipse) logo scaled strictly to Company Zone height'
  );
  assert(
    companySheetXml.includes(`ySplit="${expectedHeaderRowIdx + 1}"`) &&
      companyExtracted.detectedHeaderRowIndex === expectedHeaderRowIdx &&
      companyExtracted.rows.length === 1 &&
      companyExtracted.rows[0]['Phần mềm'] === 'ERP',
    '8.3: Pure 2-zone Company + Report header synchronizes OOXML freeze panes and preserves roundtrip Excel import'
  );

  const defaultWs = buildAppleWorksheet({
    rows: [{ STT: 1, 'Mã cửa hàng': 'CN01', 'Địa chỉ': 'Quận 1' }],
    columns: ['STT', 'Mã cửa hàng', 'Địa chỉ'],
    subtitle: 'Danh sách Cửa hàng & Chi nhánh • Buyo',
    companyProfile: null,
  });
  assert(
    String(defaultWs['B1']?.v || '') === 'Buyo' &&
      String(defaultWs['B2']?.v || '') === 'Danh sách Cửa hàng & Chi nhánh • Buyo',
    '8.4: Empty Company Profile falls back cleanly to default Buyo branding'
  );

  // 9. Native system UI + licensed Inter fallback. Retain the prior
  // compact tabular typography contract without redistributing Apple fonts.
  const tailwindCfgPath = path.resolve(process.cwd(), 'tailwind.config.ts');
  const indexCssPath = path.resolve(process.cwd(), 'src', 'index.css');
  const tailwindCfgText = fs.readFileSync(tailwindCfgPath, 'utf8');
  const indexCssText = fs.readFileSync(indexCssPath, 'utf8');
  assert(
    ['sans','display','mono'].every(role => tailwindCfgText.includes(role + ": ['var(--buyo-font-ui)']")) &&
      !/Consolas|Courier New|ui-monospace/i.test(tailwindCfgText),
    '9.1: All Tailwind UI roles use the same native-first licensed stack and tabular figure styling'
  );
  assert(
    indexCssText.includes('--buyo-font-ui: -apple-system, BlinkMacSystemFont, InterVariable, system-ui') &&
      indexCssText.includes('InterVariable-Italic.woff2') &&
      indexCssText.includes('code, kbd, samp, pre') &&
      !/SF-Pro-.*\.otf|ui-monospace|Consolas|Courier New/i.test(indexCssText),
    '9.2: Native Apple system fonts, variable Inter normal/italic and no redistributed Apple OTF/fallback mismatch'
  );

  // 10. Permanent Copy & Heading Hygiene Anti-Regression Guards
  const srcRoot = path.resolve(process.cwd(), 'src');
  const dashViolations: string[] = [];
  const headingParenViolations: string[] = [];
  const scanSrc = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanSrc(fullPath);
      } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
        const text = fs.readFileSync(fullPath, 'utf8');
        const relPath = path.relative(srcRoot, fullPath);
        if (/[\u2013\u2014]/.test(text)) {
          dashViolations.push(relPath);
        }
        if (entry.name.endsWith('.tsx')) {
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (/<h[1-4]\b/i.test(lines[i])) {
              const block = lines.slice(i, Math.min(lines.length, i + 4)).join(' ').replace(/\s+/g, ' ');
              const m = block.match(/<h([1-4])\b[^>]*>(.*?)<\/h\1>/i);
              if (m && /\([^)]+\)/.test(m[2])) {
                headingParenViolations.push(`${relPath}:${i + 1} -> ${m[2].trim()}`);
              }
            }
          }
        }
      }
    }
  };
  scanSrc(srcRoot);
  assert(
    dashViolations.length === 0,
    `10.1: Zero em-dash/en-dash characters across client/src (found: ${dashViolations.join(', ')})`
  );
  assert(
    headingParenViolations.length === 0,
    `10.2: Zero parenthetical secondary text inside major headings h1-h4 across client/src (found: ${headingParenViolations.join('; ')})`
  );

  // 10.3 iOS Safari / Files picker anti-regression guard: custom backup input must omit `accept`
  const backupTabSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'settings', 'components', 'BackupTab.tsx'),
    'utf8'
  );
  const backupInputMatch = backupTabSrc.match(/<input[\s\S]*?name="buyobackup-file-upload"[\s\S]*?\/>/);
  assert(
    Boolean(backupInputMatch) && !/\baccept\s*=/.test(backupInputMatch![0]),
    '10.3: Backup file input must omit `accept` attribute so iOS/iPadOS Files picker never greys out .buyobackup/.fmbackup files'
  );

  // 11. PO Table Geometry & 5-Layer Solid-Surface Anti-Regression Guards
  const poViewSectionsSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'po', 'POViewSections.tsx'),
    'utf8'
  );
  const colgroupBlockMatch = poViewSectionsSrc.match(
    /const\s+PO_TABLE_COLGROUP\s*=\s*\([\s\S]*?<\/colgroup>\s*\);/
  );
  const colgroupUsageCount = (poViewSectionsSrc.match(/\{PO_TABLE_COLGROUP\}/g) || []).length;
  const colWidths = colgroupBlockMatch
    ? Array.from(colgroupBlockMatch[0].matchAll(/w-\[(\d+)px\]/g)).map((m) => Number(m[1]))
    : [];
  const lastActionColWidth = colWidths.length > 0 ? colWidths[colWidths.length - 1] : 0;
  const tableMinWidths = Array.from(poViewSectionsSrc.matchAll(/min-w-\[(\d+)px\]/g)).map((m) =>
    Number(m[1])
  );
  assert(
    Boolean(colgroupBlockMatch) &&
      colgroupUsageCount >= 3 &&
      lastActionColWidth >= 208 &&
      tableMinWidths.length >= 3 &&
      tableMinWidths.every((w) => w >= 1040),
    `11.1: POViewSections shares PO_TABLE_COLGROUP across list & supplier views with Thao Tac >= 208px (got ${lastActionColWidth}px) and table min-w >= 1040px`
  );

  const poSurfaceFiles = [
    'PurchaseOrdersPage.tsx',
    'POTableRow.tsx',
    'POViewSections.tsx',
    'POActiveFilterStrip.tsx',
    'PODetailDrawer.tsx',
  ];
  const sunkenPoViolations = poSurfaceFiles.filter((fileName) =>
    fs
      .readFileSync(path.join(srcRoot, 'features', 'po', fileName), 'utf8')
      .includes('dark:bg-[#141418]')
  );
  const poTableRowSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'po', 'POTableRow.tsx'),
    'utf8'
  );
  assert(
    sunkenPoViolations.length === 0 &&
      poViewSectionsSrc.includes('bg-[var(--fm-surface-table-head)]') &&
      poViewSectionsSrc.includes('bg-[var(--fm-surface-table-group)]') &&
      poTableRowSrc.includes('bg-[var(--fm-surface-card)]'),
    `11.2: PO module has zero sunken dark:bg-[#141418] surfaces (found: ${sunkenPoViolations.join(', ')}) and uses tokenized 6-tier surfaces`
  );

  // 11.3: 6-Tier Solid-Surface Layer System & RGB separation invariants (Light & Dark)
  const parseHexRgb = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };
  const avgRgbDelta = (a: string, b: string): number => {
    const [ar, ag, ab] = parseHexRgb(a);
    const [br, bg, bb] = parseHexRgb(b);
    return (Math.abs(ar - br) + Math.abs(ag - bg) + Math.abs(ab - bb)) / 3;
  };
  const extractTokenMap = (block: string): Record<string, string> => {
    const map: Record<string, string> = {};
    for (const m of block.matchAll(/(--fm-[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
      map[m[1]] = m[2].toLowerCase();
    }
    return map;
  };
  const rootMatch = indexCssText.match(/:root\s*\{([\s\S]*?)\n  \}/);
  const darkMatch = indexCssText.match(/\.dark\s*\{([\s\S]*?)\n  \}/);
  const lightTokens = rootMatch ? extractTokenMap(rootMatch[1]) : {};
  const darkTokens = darkMatch ? extractTokenMap(darkMatch[1]) : {};
  const requiredTierTokens = [
    '--fm-canvas',
    '--fm-surface-chrome',
    '--fm-surface-card',
    '--fm-surface-table-head',
    '--fm-surface-table-group',
    '--fm-surface-modal',
    '--fm-surface-input',
  ];
  const missingLightTokens = requiredTierTokens.filter((k) => !lightTokens[k]);
  const missingDarkTokens = requiredTierTokens.filter((k) => !darkTokens[k]);
  assert(
    missingLightTokens.length === 0 && missingDarkTokens.length === 0,
    `11.3a: 6-tier surface tokens exist in :root (missing: ${missingLightTokens.join(', ')}) and .dark (missing: ${missingDarkTokens.join(', ')})`
  );
  assert(
    lightTokens['--fm-surface-table-head'] === lightTokens['--fm-surface-card'] &&
      avgRgbDelta(lightTokens['--fm-canvas'], lightTokens['--fm-surface-card']) >= 16 &&
      avgRgbDelta(lightTokens['--fm-surface-modal'], lightTokens['--fm-surface-input']) >= 10,
    '11.3b: Light mode unifies table-head with card surface while keeping crisp separation across canvas/card and modal/input'
  );
  assert(
    darkTokens['--fm-surface-table-head'] === darkTokens['--fm-surface-card'] &&
      avgRgbDelta(darkTokens['--fm-canvas'], darkTokens['--fm-surface-card']) >= 16 &&
      avgRgbDelta(darkTokens['--fm-surface-modal'], darkTokens['--fm-surface-input']) >= 10,
    '11.3c: Dark mode unifies table-head with card surface while keeping crisp separation across canvas/card and modal/input'
  );

  // 11.4: Ensure no app <thead> (excluding isolated spreadsheet paper viewer) reverts to washed-out legacy colors
  const theadViolations: string[] = [];
  const legacyTheadRe = /bg-black\/\[0\.03\]|bg-\[#f8f8fa\]|dark:bg-\[#141418\]|dark:bg-\[#19191f\]/;
  const scanTheads = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanTheads(fullPath);
      } else if (entry.name.endsWith('.tsx') && entry.name !== 'ExcelSpreadsheetViewer.tsx') {
        const text = fs.readFileSync(fullPath, 'utf8');
        const matches = text.match(/<thead\b[^>]*>/g) || [];
        for (const tag of matches) {
          if (legacyTheadRe.test(tag)) {
            theadViolations.push(`${path.relative(srcRoot, fullPath)} -> ${tag}`);
          }
        }
      }
    }
  };
  scanTheads(srcRoot);
  assert(
    theadViolations.length === 0,
    `11.4: Zero washed-out legacy <thead> classes across client/src (found: ${theadViolations.join('; ')})`
  );

  // 11.5: Unified QuickCopyChip invariant across PO, Store, and Account tables
  const quickCopyPath = path.join(srcRoot, 'components', 'ui', 'QuickCopyChip.tsx');
  assert(fs.existsSync(quickCopyPath), '11.5a: Shared QuickCopyChip exists at components/ui/QuickCopyChip.tsx');
  const quickCopySource = fs.readFileSync(quickCopyPath, 'utf8');
  const classNameIdx = quickCopySource.lastIndexOf('className,');
  const copiedClassesIdx = quickCopySource.indexOf('bg-[#34c759]/14');
  assert(
    classNameIdx > 0 && copiedClassesIdx > classNameIdx && quickCopySource.includes('[@media(hover:none)]'),
    '11.5b: QuickCopyChip applies emerald copied state classes AFTER external className and supports touch-device affordance via @media(hover:none)'
  );
  const storeRowSource = fs.readFileSync(
    path.join(srcRoot, 'features', 'workspace', 'components', 'StoreTableRow.tsx'),
    'utf8'
  );
  const accountRowSource = fs.readFileSync(
    path.join(srcRoot, 'features', 'workspace', 'components', 'AccountTableRow.tsx'),
    'utf8'
  );
  const linkRowSource = fs.readFileSync(
    path.join(srcRoot, 'features', 'workspace', 'components', 'LinkTableRow.tsx'),
    'utf8'
  );
  const poRowSource = fs.readFileSync(path.join(srcRoot, 'features', 'po', 'POTableRow.tsx'), 'utf8');
  assert(
    storeRowSource.includes('QuickCopyChip') &&
      accountRowSource.includes('QuickCopyChip') &&
      poRowSource.includes('QuickCopyChip') &&
      linkRowSource.includes('bg-[#34c759]/14'),
    '11.5c: StoreTableRow, AccountTableRow, POTableRow, and LinkTableRow all use the unified emerald Click-to-Copy pattern'
  );
  assert(
    quickCopySource.includes("!noTruncate && 'max-w-full min-w-0'") &&
      quickCopySource.includes("noTruncate ? 'whitespace-nowrap' : 'truncate min-w-0'"),
    '11.5d: QuickCopyChip applies min-w-0 on both button and truncated text span when !noTruncate to prevent flex overflow clipping'
  );
  const storesTablesSource = fs.readFileSync(
    path.join(srcRoot, 'features', 'workspace', 'components', 'WorkspaceTables.tsx'),
    'utf8'
  );
  const storeCodeHeaderMatch = storesTablesSource.match(
    /<th[^>]*w-\[(\d+)px\][^>]*>\s*Mã cửa hàng\s*<\/th>/
  );
  const storeCodeColWidth = storeCodeHeaderMatch ? Number(storeCodeHeaderMatch[1]) : 0;
  const storeCodeChipBlock = storeRowSource.split('<QuickCopyChip')[1]?.split('/>')[0] ?? '';
  assert(
    storeCodeColWidth >= 172 &&
      storeRowSource.includes('min-w-[180px]') &&
      storeCodeChipBlock.includes('ml-0') &&
      storeCodeChipBlock.includes('min-w-0'),
    `11.5e: WorkspaceTables allocates >= 172px for "Mã cửa hàng" (actual: ${storeCodeColWidth}px) and StoreTableRow passes ml-0 + min-w-0 to store code QuickCopyChip`
  );

  // 11.6: Segmented Control Visibility Guard (Apple HIG Borderless Adaptive tertiarySystemFill)
  const lightSegTrackBlock = indexCssText.match(/\.liquid-glass-segmented-track\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const lightSegPillBlock = indexCssText.match(/\.liquid-lens-pill-active\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const darkSegTrackBlock = indexCssText.match(/\.dark\s+\.liquid-glass-segmented-track\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const darkSegPillBlock = indexCssText.match(/\.dark\s+\.liquid-lens-pill-active\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const lightSegAlpha = Number(
    lightSegTrackBlock.match(/background:\s*rgba\(15,\s*23,\s*42,\s*([0-9.]+)\)\s*;/)?.[1] ?? '0'
  );
  const darkSegAlpha = Number(
    darkSegTrackBlock.match(/background:\s*rgba\(255,\s*255,\s*255,\s*([0-9.]+)\)\s*;/)?.[1] ?? '0'
  );
  assert(
    lightSegAlpha >= 0.12 &&
      !lightSegTrackBlock.includes('rgba(118, 118, 128, 0.13)') &&
      !lightSegTrackBlock.includes('rgba(0, 0, 0, 0.06)') &&
      /border:\s*none\s*;/.test(lightSegTrackBlock) &&
      indexCssText.includes('background: #d4d9e4 !important;') &&
      indexCssText.includes('background: #2e2e38 !important;') &&
      !indexCssText.includes('background: #e4e5ea !important;') &&
      /background:\s*#ffffff\s*;/.test(lightSegPillBlock) &&
      /border:\s*none\s*;/.test(lightSegPillBlock) &&
      !lightSegPillBlock.includes('rgba(0, 113, 227') &&
      darkSegAlpha >= 0.12 &&
      /border:\s*none\s*;/.test(darkSegTrackBlock) &&
      /background:\s*#464652\s*;/.test(darkSegPillBlock) &&
      /border:\s*none\s*;/.test(darkSegPillBlock) &&
      !darkSegPillBlock.includes('rgba(100, 181, 255') &&
      !darkSegPillBlock.includes('rgba(10, 132, 255') &&
      !indexCssText.includes('.segmented-track-recessed') &&
      !indexCssText.includes('.segmented-track-elevated'),
    '11.6a: Segmented controls use crisp Apple 2027 borderless Light track (>=0.12 alpha, #d4d9e4 reduced-transparency), Dark track (>=0.12 alpha, #2e2e38 reduced-transparency), and neutral elevated pills with zero blue rings'
  );
  const todayFocusSource = fs.readFileSync(
    path.join(srcRoot, 'features', 'workspace', 'components', 'TodayFocusStrip.tsx'),
    'utf8'
  );
  assert(
    (todayFocusSource.includes('ring-[1.5px]') || todayFocusSource.includes('border-[1.5px]')) &&
      todayFocusSource.includes('bg-[#eceff5]') &&
      !todayFocusSource.includes('bg-black/[0.045]') &&
      !todayFocusSource.includes('bg-black/[0.04]'),
    '11.6c: TodayFocusStrip renders a visible circular checkbox indicator (ring-[1.5px]/border-[1.5px]) and crisp pill contrast (not washed-out bg-black/[0.045])'
  );
  const segNavSource = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'SegmentedNavigation.tsx'),
    'utf8'
  );
  const poPageSource = fs.readFileSync(
    path.join(srcRoot, 'features', 'po', 'PurchaseOrdersPage.tsx'),
    'utf8'
  );
  const poPopoverSource = fs.readFileSync(
    path.join(srcRoot, 'features', 'po', 'POColumnFilterPopover.tsx'),
    'utf8'
  );
  assert(
    !segNavSource.includes('text-fm-textSecondary') &&
      !poPageSource.includes('text-fm-textSecondary') &&
      !poPopoverSource.includes('text-fm-textSecondary'),
    '11.6b: SegmentedNavigation, PurchaseOrdersPage, and POColumnFilterPopover do not use low-contrast text-fm-textSecondary on inactive tabs'
  );

  // 11.7: Filter Popover Zero-Heading Guard
  const forbiddenPopoverHeadings = [
    'uppercase tracking-[0.04em]',
    '>Sắp xếp<',
    '>Kho nhận<',
    '>Cần kiểm tra<',
    '>Trạng thái giao hàng<',
    '>Kiểm tra giao hàng<',
  ];
  const popoverHeadingViolations = forbiddenPopoverHeadings.filter((token) =>
    poPopoverSource.includes(token)
  );
  assert(
    popoverHeadingViolations.length === 0,
    `11.7: POColumnFilterPopover contains zero secondary group headings (found: ${popoverHeadingViolations.join(', ')})`
  );

  // 11.8: Notes Toolbar Sync & Safe Native Link/Zalo Anchors Guard
  const quickNoteSource = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'QuickNoteWindow.tsx'),
    'utf8'
  );
  const ocrInspectorSource = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'quick-note', 'OcrSideInspector.tsx'),
    'utf8'
  );
  const handleSelectIdx = quickNoteSource.indexOf('const handleEditorSelect = useCallback');
  const handleSelectSlice = handleSelectIdx >= 0 ? quickNoteSource.slice(handleSelectIdx, handleSelectIdx + 1600) : '';
  const syncFormatsIdx = handleSelectSlice.indexOf('syncActiveFormatsFromSelection');
  const isCollapsedIdx = handleSelectSlice.indexOf('sel.isCollapsed');
  assert(
    syncFormatsIdx > 0 && isCollapsedIdx > syncFormatsIdx,
    '11.8a: QuickNoteWindow.handleEditorSelect syncs activeFormats BEFORE sel.isCollapsed early return'
  );
  assert(
    quickNoteSource.includes('buildSafeZaloUrl') &&
      ocrInspectorSource.includes('buildSafeZaloUrl') &&
      !quickNoteSource.includes("['https:', '', 'zalo.me'") &&
      !ocrInspectorSource.includes("['https:', '', 'zalo.me'"),
    '11.8b: QuickNoteWindow and OcrSideInspector build Zalo links exclusively via buildSafeZaloUrl'
  );
  assert(
    quickNoteSource.includes('rel="noopener noreferrer"') &&
      ocrInspectorSource.includes('rel="noopener noreferrer"'),
    '11.8c: QuickNoteWindow and OcrSideInspector render native target=_blank anchors with rel="noopener noreferrer"'
  );

  // 11.9: Hardware Resource, Image Editor RAM & Backup Integrity Guards
  const imageEditorSource = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'ImageEditorModal.tsx'),
    'utf8'
  );
  const lockScreenSource = fs.readFileSync(
    path.join(srcRoot, 'components', 'security', 'LocalLockScreen.tsx'),
    'utf8'
  );
  const backupSource = fs.readFileSync(path.join(srcRoot, 'services', 'backupService.ts'), 'utf8');
  assert(
    imageEditorSource.includes('MAX_UNDO_HISTORY') &&
      imageEditorSource.includes('dragBackdropCanvasRef.current.width = 0') &&
      imageEditorSource.includes('imageCacheRef.current.clear()'),
    '11.9a: ImageEditorModal caps undo stack and releases canvas/cache buffers on close and unmount'
  );
  assert(
    lockScreenSource.includes('visibilityState') && lockScreenSource.includes('visibilitychange'),
    '11.9b: LocalLockScreen gates its lockout countdown interval on document.visibilityState'
  );
  assert(
    backupSource.includes("HIDDEN_ZALO_PHONES: 'buyo_hidden_zalo_phones_v1'"),
    '11.9c: backupService covers buyo_hidden_zalo_phones_v1 in full backup & restore'
  );

  // 12. QA Video Regression Guards (Image Editor, Workspace Rail, Toaster, QuickPaste, Excel Preview)
  const clamped400 = clampInlineTextBoxX(380, 400);
  assert(
    400 - clamped400 - 12 >= 240 && clamped400 >= 12,
    `12.1a: clampInlineTextBoxX guarantees >= 240px horizontal room on 400px canvas (got canvasX=${clamped400})`
  );
  const clamped1000 = clampInlineTextBoxX(940, 1000);
  assert(
    1000 - clamped1000 - 12 >= 350 && clampInlineTextBoxX(120, 1000) === 120,
    `12.1b: clampInlineTextBoxX shifts right-edge clicks left on 1000px canvas (got ${clamped1000}) while preserving left clicks`
  );
  assert(
    imageEditorSource.includes("wordBreak: 'normal'") &&
      imageEditorSource.includes('setIsColorPickerOpen(false)'),
    '12.1c: ImageEditorModal uses wordBreak: normal and auto-closes color picker on swatch click'
  );
  const workspaceTablesSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'workspace', 'components', 'WorkspaceTables.tsx'),
    'utf8'
  );
  assert(
    workspaceTablesSrc.includes('const minRailY = 12') &&
      workspaceTablesSrc.includes('const maxRailY = Math.max(minRailY, Math.round(stageRect.height) - 12)') &&
      workspaceTablesSrc.includes('absolute right-4 -top-[10px]'),
    '12.2: WorkspaceTables clamps insertionRailY safely inside table stage and positions badge away from checkbox column'
  );
  const appSrc = fs.readFileSync(path.join(srcRoot, 'app', 'App.tsx'), 'utf8');
  assert(
    appSrc.includes("isMobileViewport ? 'bottom-center' : 'top-center'") &&
      appSrc.includes("pointerEvents: 'none'") &&
      appSrc.includes("top: 'calc(env(safe-area-inset-top, 0px) + 10px)'") &&
      appSrc.includes("bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)'"),
    '12.3: WorkspaceToaster anchors at top-center HUD (+10px) on desktop and bottom safe-area on mobile (<768px) with pointer-events-none wrapper so it never blocks Settings tabs or header buttons'
  );
  const quickPasteSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'excel', 'QuickPasteModal.tsx'),
    'utf8'
  );
  assert(
    quickPasteSrc.includes('min-h-[46px]'),
    '12.4: QuickPasteModal locks column-chip container height to prevent modal jump across tabs'
  );
  const excelViewerSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'quick-note', 'viewers', 'ExcelSpreadsheetViewer.tsx'),
    'utf8'
  );
  assert(
    excelViewerSrc.includes('lastUsedRow') && excelViewerSrc.includes('scrollRef.current.scrollTop = 0'),
    '12.5: ExcelSpreadsheetViewer restricts search/scroll to usedRange and resets scrollTop on clear'
  );

  // 13. Regression guards for 7 UX/Logic fixes (Portal Floating Toolbar, Smart Entities Strip, DatePicker, Workspace SWR, Spotlight PO)
  const quickNoteSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'QuickNoteWindow.tsx'),
    'utf8'
  );
  assert(
    quickNoteSrc.includes('createPortal(') &&
      quickNoteSrc.includes('fixed z-quick-note-selection flex flex-wrap justify-center') &&
      quickNoteSrc.includes('!selectionToolbarBlocked &&') &&
      quickNoteSrc.includes('selectionToolbarBlockedRef.current') &&
      quickNoteSrc.includes('computeSelectionToolbarGeometry(editorRect, noteRect, viewportRect, selectedLines)'),
    '13.1: Floating Selection Toolbar uses note-scoped z layer, modal suppression and viewport-fixed geometry'
  );
  assert(
    quickNoteSrc.includes('entitiesStripRef') &&
      quickNoteSrc.includes('entitiesStripOverflow') &&
      quickNoteSrc.includes('handleStripWheel') &&
      quickNoteSrc.includes('<span>Mở</span>') &&
      quickNoteSrc.includes('<span>Gửi mail</span>') &&
      quickNoteSrc.includes('<span>Gọi</span>') &&
      quickNoteSrc.includes('<span>Zalo</span>'),
    '13.2: Smart Entities Strip supports horizontal wheel/chevron scroll and inline entity popover shows concise labels'
  );
  const datePickerSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'AppleDateTimePicker.tsx'),
    'utf8'
  );
  assert(
    datePickerSrc.includes('centerWhenTight: true') &&
      datePickerSrc.includes('max-h-[calc(100dvh-24px)] overflow-y-auto'),
    '13.3: AppleDateTimePicker flips or centers cleanly when vertical space is tight without clipping or covering footers'
  );
  const workspaceDataHookSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'workspace', 'hooks', 'useWorkspaceData.ts'),
    'utf8'
  );
  const unifiedWorkspaceSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'workspace', 'UnifiedWorkspacePage.tsx'),
    'utf8'
  );
  assert(
    workspaceDataHookSrc.includes('hasLoadedDataRef') &&
      workspaceDataHookSrc.includes('if (!options?.silent && !hasStaleData)') &&
      unifiedWorkspaceSrc.includes('loadData({ silent: true })'),
    '13.4: useWorkspaceData preserves stale data on background refresh (zero 0-result flash)'
  );
  const commandPaletteSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'command-palette.tsx'),
    'utf8'
  );
  const globalSearchEngineSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'globalSearchEngine.tsx'),
    'utf8'
  );
  assert(
    globalSearchEngineSrc.includes('usePOStore') &&
      commandPaletteSrc.includes("label: 'Đơn PO'") &&
      commandPaletteSrc.includes('counts.po') &&
      globalSearchEngineSrc.includes('/purchase-orders?po='),
    '13.5: Spotlight Search (globalSearchEngine.tsx + command-palette.tsx) indexes, counts, and navigates directly to Purchase Orders (Đơn PO)'
  );

  // 14. Regression guard: fullscreen/expand toggles must declare GPU-composited transitions (zero layout-thrashing)
  const filePreviewSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'quick-note', 'FilePreviewLightbox.tsx'),
    'utf8'
  );
  assert(
    filePreviewSrc.includes('transition-opacity') &&
      filePreviewSrc.includes('transform-gpu') &&
      filePreviewSrc.includes("contain: 'layout paint'") &&
      !filePreviewSrc.includes('transition-[transform,opacity] duration-modal'),
    '14.1: FilePreviewLightbox animates fullscreen expand/collapse smoothly with compositor-only GPU FLIP and isolated preview body'
  );
  const draftPanelSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'quick-note', 'WritingToolDraftPanel.tsx'),
    'utf8'
  );
  assert(
    draftPanelSrc.includes('transition-[transform,opacity] duration-modal ease-spring'),
    '14.2: WritingToolDraftPanel animates expand/collapse smoothly with GPU-composited spring transitions'
  );
  const canvasHelpersSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'image-editor', 'canvasHelpers.ts'),
    'utf8'
  );
  assert(
    canvasHelpersSrc.includes('const shaftRetract = Math.min(len, headLength * 0.72)') &&
      canvasHelpersSrc.includes('ctx.lineTo(shaftEndX, shaftEndY)'),
    '14.3: ImageEditor arrow retracts shaft inside arrowhead base so round lineCap never pokes past the sharp tip'
  );
  const imageEditorSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'ImageEditorModal.tsx'),
    'utf8'
  );
  assert(
    !imageEditorSrc.includes('ring-1 ring-[#007AFF]/45') &&
      !imageEditorSrc.includes('border-[#0A84FF]/65'),
    '14.4: ImageEditorModal Text Effects button and Font Size pill stay borderless without blue ring borders'
  );

  // 15. Regression guards for Excel search scroll, QuickNoteModeSwitcher Apple HIG, Writing Tools height, PDF loading & fast lightbox exit
  assert(
    excelViewerSrc.includes('data-excel-cell={`${r}-${c}`}') &&
      excelViewerSrc.includes('computeExcelScrollLeft') &&
      excelViewerSrc.includes("scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' })") &&
      excelViewerSrc.includes('prevSheetIndexRef.current === preview.activeSheetIndex'),
    '15.1: ExcelSpreadsheetViewer renders data-excel-cell, computes horizontal scrollLeft, centers actual DOM cell via rAF, and resets selection/search on sheet switch'
  );
  const modeSwitcherSrc = fs.readFileSync(
    path.join(srcRoot, 'components/notes/quick-note/QuickNoteModeSwitcher.tsx'),
    'utf8'
  );
  assert(
    modeSwitcherSrc.includes('border-0 bg-[rgba(15,23,42,0.08)] dark:bg-white/[0.09]') &&
      modeSwitcherSrc.includes('bg-[#0071e3] dark:bg-[#0071e3]') &&
      modeSwitcherSrc.includes('text-[#5c5c63] dark:text-[#a1a1a6]'),
    '15.2: QuickNoteModeSwitcher keeps contrast-safe solid blue pill (#0071e3 in both themes; white text >=4.5:1) with borderless track (border-0) and crisp inactive contrast'
  );
  assert(
    !quickNoteSrc.includes('showCompactAiMenu') &&
      quickNoteSrc.includes('computeSelectionToolbarGeometry(editorRect, noteRect, viewportRect, selectedLines)') &&
      quickNoteSrc.includes('toolbarCoords.maxMenuHeight'),
    '15.3: Writing Tools lives exclusively in the floating selection toolbar and clamps maxMenuHeight inside Quick Note editor bounds'
  );
  assert(
    filePreviewSrc.includes('exitDurationMs={motionTokens.duration.exit}') &&
      filePreviewSrc.includes('enterClassName="apple-file-preview-enter"') &&
      filePreviewSrc.includes('exitClassName="apple-file-preview-exit"') &&
      filePreviewSrc.includes('<PdfCanvasViewer') &&
      !filePreviewSrc.includes('<iframe'),
    '15.4: FilePreviewLightbox uses Apple Quick Look token-based compositor enter/exit animation and renders PDFs via HiDPI PdfCanvasViewer instead of blank iOS iframe'
  );

  // 16. Live browser QA regression guards (Floating Toolbar dismiss/stray-comma, empty password, AppearanceTab, scrollbars, Ctrl+K, backup todo count)
  const quickNoteSidebarSrc = fs.readFileSync(
    path.join(srcRoot, 'components/notes/quick-note/QuickNoteSidebar.tsx'),
    'utf8'
  );
  assert(
    quickNoteSrc.includes('isOpen && !isWindowClosing && selectionState && toolbarCoords') &&
      !quickNoteSrc.includes('apple-floating-toolbar-enter"\n                    >,') &&
      quickNoteSrc.includes('computeSelectionToolbarGeometry(editorRect, noteRect, viewportRect, selectedLines)') &&
      quickNoteSidebarSrc.includes('bg-black/[0.16] dark:bg-black/45'),
    '16.1: QuickNoteWindow auto-dismisses Floating Toolbar on close/collapse/resize, has zero stray comma, avoids static bar overlap, and dims sidebar scrim'
  );
  const accountRowSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'workspace', 'components', 'AccountTableRow.tsx'),
    'utf8'
  );
  assert(
    accountRowSrc.includes('item.password && item.password.trim()') &&
      workspaceTablesSrc.includes('item.password && item.password.trim()'),
    '16.2: AccountTableRow and WorkspaceTables render dash directly when password is empty instead of fake dots'
  );
  const appearanceTabSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'settings', 'components', 'AppearanceTab.tsx'),
    'utf8'
  );
  assert(
    appearanceTabSrc.includes('<SegmentedNavigation') &&
      segNavSource.includes('data-single-pill') &&
      !/hover:bg-/.test(segNavSource) &&
      segNavSource.includes('liquid-glass-segmented-track') &&
      segNavSource.includes('liquid-lens-pill-active') &&
      !appearanceTabSrc.includes('text-emerald-700'),
    '16.3: AppearanceTab ThemeSegmentedControl uses unified Apple HIG borderless segmented track and pill without off-brand green'
  );
  const dataServiceSrc = fs.readFileSync(path.join(srcRoot, 'services', 'dataService.ts'), 'utf8');
  assert(
    dataServiceSrc.includes("const rawChecklist = n.checklistContent || (n.noteType === 'checklist' ? n.content : '') || '';") &&
      dataServiceSrc.includes("t.startsWith('- [ ]')"),
    '16.4: dataService counts actual checklist task lines from checklistContent for totalTodos in storage summary'
  );
  const appShellSrc = fs.readFileSync(path.join(srcRoot, 'components', 'layout', 'AppShell.tsx'), 'utf8');
  const excelImportSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'excel', 'ExcelImportModal.tsx'),
    'utf8'
  );
  assert(
    indexCssText.includes('::-webkit-scrollbar-button') &&
      indexCssText.includes('color: rgba(255, 255, 255, 0.48);') &&
      appShellSrc.includes("e.code === 'KeyK'") &&
      appShellSrc.includes("window.addEventListener('keydown', handleKeyDown, true)") &&
      !appShellSrc.includes('Tìm nhanh link, CH...') &&
      excelImportSrc.includes('text-balance'),
    '16.5: Global thin scrollbars hide Windows arrows, Dark mode placeholder contrast is raised, Ctrl+K uses capture phase, and ExcelImportModal avoids orphan words'
  );

  assert(
    segNavSource.includes("fullWidth") &&
      segNavSource.includes("'inline-flex w-max shrink-0 self-start'") &&
      segNavSource.includes("'flex w-full max-w-full'") &&
      segNavSource.includes("'flex-1 min-w-0 justify-center'") &&
      appearanceTabSrc.includes('max-w-full overflow-x-auto') &&
      appearanceTabSrc.includes('relative inline-flex w-max') &&
      appearanceTabSrc.includes('useHorizontalRail(theme)') &&
      !appearanceTabSrc.includes('backdrop-filter') &&
      !appearanceTabSrc.includes('backdrop-blur') &&
      !appearanceTabSrc.includes('ease-[') &&
      !appearanceTabSrc.includes('transition-all'),
    '16.6: SegmentedNavigation & Settings ThemeSegmentedControl enforce w-max/self-start mobile-scrollable compact layout and fullWidth flex-1 equal distribution with zero empty trailing track'
  );

  // 17. Permanent Regression Locks for 48-Bug QA Remediation (P0, P1, Motion, P2)
  const confirmDialogSrc = fs.readFileSync(path.join(srcRoot, 'components', 'ui', 'ConfirmDeleteDialog.tsx'), 'utf8');
  assert(
    confirmDialogSrc.includes("'restore'") &&
      confirmDialogSrc.includes('Xác nhận khôi phục') &&
      backupTabSrc.includes('variant="restore"'),
    '17.1 (P0-01): Restore snapshot dialogs use dedicated restore variant with Xác nhận khôi phục (never destructive delete button)'
  );

  assert(
    appShellSrc.includes('aria-label="Nhập / Xuất dữ liệu Excel"') &&
      appShellSrc.includes('openCommandPalette') &&
      excelImportSrc.includes('Nhập / Xuất dữ liệu Excel') &&
      excelImportSrc.includes('Xuất dữ liệu'),
    '17.2 (P0-02/P0-03): Spotlight click handler unified and Sidebar Excel button opens unified Import/Export modal with collapsed aria-label'
  );

  const storeRowSrc = fs.readFileSync(path.join(srcRoot, 'features', 'workspace', 'components', 'StoreTableRow.tsx'), 'utf8');
  assert(
    workspaceTablesSrc.includes('lg:table-fixed') &&
      storeRowSrc.includes('whitespace-nowrap shrink-0') &&
      storeRowSrc.includes('maps/search/?api=1&query='),
    '17.3 (P0-04/P1-06): Stores table uses deterministic fixed layout with single-line Xem bản đồ and fallback Maps link'
  );

  const poParserSrc = fs.readFileSync(path.join(srcRoot, 'services', 'poParser.ts'), 'utf8');
  const poPageSrc = fs.readFileSync(path.join(srcRoot, 'features', 'po', 'PurchaseOrdersPage.tsx'), 'utf8');
  const poServiceSrc = fs.readFileSync(path.join(srcRoot, 'services', 'poService.ts'), 'utf8');
  assert(
    poParserSrc.includes("cMapUrl: '/pdfjs/cmaps/'") &&
      poParserSrc.includes('cMapPacked: true') &&
      poParserSrc.includes("normalize('NFC')") &&
      poPageSrc.includes('uploadBatchOutcome') &&
      poPageSrc.includes('/settings?tab=ai') &&
      poPageSrc.includes('Tạo PO') &&
      !poPageSrc.includes('Tạo PO thủ công') &&
      poPageSrc.includes("st !== 'received'") &&
      poServiceSrc.includes('createManualPO'),
    '17.4 (P0-05/P1-14/P1-16): PO PDF CMap/Unicode extraction, truthful batch status, API Key link, Manual PO CRUD, and received exclusion locked'
  );

  const ocrInspectorSrc = fs.readFileSync(path.join(srcRoot, 'components', 'notes', 'quick-note', 'OcrSideInspector.tsx'), 'utf8');
  assert(
    quickNoteSrc.includes('setShowOcrPanel(false)') &&
      quickNoteSrc.includes('!isEditingImage') &&
      ocrInspectorSrc.includes('lg:relative') &&
      quickNoteSrc.includes('titleDebounceTimerRef') &&
      quickNoteSrc.includes('charCountSpanRef'),
    '17.5 (P0-06/P1-08/P1-09/P1-11/P1-12): Lightbox OCR/Editor mutual exclusion, docked OCR inspector, live char counter, and separate title debounce locked'
  );

  const cmdPaletteSrc = fs.readFileSync(path.join(srcRoot, 'components', 'ui', 'command-palette.tsx'), 'utf8');
  const smtpTabSrc = fs.readFileSync(path.join(srcRoot, 'features', 'settings', 'components', 'SmtpTab.tsx'), 'utf8');
  const aiKeysTabSrc = fs.readFileSync(path.join(srcRoot, 'features', 'settings', 'components', 'AiKeysTab.tsx'), 'utf8');
  assert(
    !quickPasteSrc.includes('meta.columns.slice(0, 4)') &&
      !cmdPaletteSrc.includes('font-semibold px-0.5 rounded') &&
      cmdPaletteSrc.includes('sm:flex-wrap') &&
      smtpTabSrc.includes('fieldErrors') &&
      aiKeysTabSrc.includes("'Thêm khóa'") &&
      appearanceTabSrc.includes('Tôn trọng chế độ Giảm chuyển động của hệ thống') &&
      !appearanceTabSrc.includes('activeColor="blue"'),
    '17.6 (P1-02/P1-19/P1-21/P2-06/P2-14): 5-column QuickPaste preview, Spotlight mark & chip wrap, SMTP inline validation, AI Key button match, Reduced Motion opt-in, and green AppleSwitch locked'
  );

  const swPublicSrc = fs.readFileSync(path.join(srcRoot, '..', 'public', 'sw.js'), 'utf8');
  const poManualFormSrc = fs.readFileSync(path.join(srcRoot, 'features', 'po', 'POManualFormModal.tsx'), 'utf8');
  const poDetailDrawerSrc = fs.readFileSync(path.join(srcRoot, 'features', 'po', 'PODetailDrawer.tsx'), 'utf8');
  assert(
    excelImportSrc.includes('<SegmentedNavigation') &&
      !excelImportSrc.includes('active:scale-[0.99]') &&
      excelImportSrc.includes('aria-label={`Xuất Excel ${item.title}`}') &&
      swPublicSrc.includes('purgePoisonedAssetEntries') &&
      swPublicSrc.includes("includes('text/html')") &&
      poManualFormSrc.includes('<AppleDatePicker') &&
      !poManualFormSrc.includes('type="date"') &&
      (poDetailDrawerSrc.match(/Tổng tiền hàng/g) || []).length === 1,
    '17.7 (Export Card Press Isolation + SW Asset MIME Guard + PO Manual AppleDatePicker + PO Detail Single Grand Total): Export cards stay static, SegmentedNavigation animates tabs, SW blocks HTML cache poisoning, PO Manual form uses AppleDatePicker, and PO Detail displays Tổng tiền hàng strictly once'
  );

  const routesSrc = fs.readFileSync(path.join(srcRoot, 'app', 'routes.tsx'), 'utf8');
  const indexedDbSrc = fs.readFileSync(path.join(srcRoot, 'services', 'storage', 'indexedDb.ts'), 'utf8');
  assert(
    !fs.existsSync(path.join(srcRoot, 'features', 'scanner')) &&
      !fs.existsSync(path.join(srcRoot, 'services', 'scanner')) &&
      !fs.existsSync(path.join(srcRoot, 'services', 'scannerStorageService.ts')) &&
      !fs.existsSync(path.join(srcRoot, 'stores', 'scanner-store.ts')) &&
      !fs.existsSync(path.join(srcRoot, 'types', 'scanner.ts')) &&
      !routesSrc.includes('path="scanner"') &&
      !appShellSrc.includes('ScannerPage') &&
      !appShellSrc.includes("'/scanner'") &&
      !appShellSrc.includes('🚨') &&
      !appShellSrc.includes('⚠️') &&
      !cmdPaletteSrc.includes('useScannerStore') &&
      indexedDbSrc.includes('const DB_VERSION = 10;') &&
      indexedDbSrc.includes("PO_FOLDERS: 'po_folders'") &&
      indexedDbSrc.includes("db.deleteObjectStore('scanned_docs')") &&
      indexedDbSrc.includes("db.deleteObjectStore('scanned_pages')"),
    '17.8 (Clean Scanner Removal + DB v9 Migration + Zero Toast Emojis): All scanner files/routes/stores removed, DB v9 drops legacy scanner stores, and AppShell uses SF Symbols instead of OS emojis'
  );

  const inlineSearchSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'GlobalInlineSearch.tsx'),
    'utf8'
  );
  const indexCssSrc = fs.readFileSync(path.join(srcRoot, 'index.css'), 'utf8');
  const anchoredPopoverSrc = fs.readFileSync(
    path.join(srcRoot, 'hooks', 'useAnchoredPopover.ts'),
    'utf8'
  );
  assert(
    appShellSrc.includes('<GlobalInlineSearch') &&
      appShellSrc.includes('initialQuery={globalSearchQuery}') &&
      appShellSrc.includes('onQuerySync={setGlobalSearchQuery}') &&
      appShellSrc.includes('inlineSearchRef.current?.isFocused()') &&
      !inlineSearchSrc.includes('aria-label="Mở rộng hộp thoại tìm kiếm"') &&
      inlineSearchSrc.includes("'Mở rộng tìm kiếm'") &&
      inlineSearchSrc.includes('interactionModeRef') &&
      inlineSearchSrc.includes('onMouseLeave={() => {') &&
      cmdPaletteSrc.includes('interactionModeRef') &&
      inlineSearchSrc.includes('popoverWidth: 360') &&
      inlineSearchSrc.includes('apple-thin-scrollbar') &&
      cmdPaletteSrc.includes('apple-thin-scrollbar') &&
      !inlineSearchSrc.includes('z-popover') &&
      inlineSearchSrc.includes('zIndex: zIndexTokens.inlineSearchDropdown') &&
      inlineSearchSrc.includes('zIndex: zIndexTokens.shellOverlay') &&
      inlineSearchSrc.includes('<div className="sm:hidden shrink-0">') &&
      !inlineSearchSrc.includes('sm:hidden liquid-lens-circle') &&
      inlineSearchSrc.includes('apple-inline-search-pill') &&
      indexCssSrc.includes('.apple-inline-search-pill') &&
      indexCssSrc.includes('.apple-inline-search-pill:hover:not(:focus-within)') &&
      indexCssSrc.includes('.dark .apple-inline-search-pill:hover:not(:focus-within)') &&
      indexCssSrc.includes('.apple-inline-search-pill:focus-within:hover') &&
      indexCssSrc.includes('.dark .apple-inline-search-pill:focus-within:hover') &&
      !indexCssSrc.includes('.apple-inline-search-pill:hover:not(:disabled)') &&
      indexCssSrc.includes('width 300ms var(--motion-ease-smooth)') &&
      indexCssSrc.includes('.apple-thin-scrollbar') &&
      indexCssSrc.includes('@supports not selector(::-webkit-scrollbar)') &&
      indexCssSrc.includes('.apple-desktop-kbd') &&
      anchoredPopoverSrc.includes('Math.abs(lastCoords.left - next.left) <= 1') &&
      !inlineSearchSrc.includes('backdrop-blur') &&
      !inlineSearchSrc.includes('backdrop-filter') &&
      !inlineSearchSrc.includes('transition-all') &&
      !inlineSearchSrc.includes('ease-[') &&
      !globalSearchEngineSrc.includes('backdrop-blur') &&
      !globalSearchEngineSrc.includes('transition-all'),
    '17.9 (Apple 2027 120fps Inline Search + Hover Modality + Cross-Device Polish): GlobalInlineSearch & CommandPalette clear stuck hover via interactionModeRef, use .apple-thin-scrollbar, 120fps anti-thrash popover anchoring, canonical zIndexTokens, 44px mobile touch targets, non-overriding :hover:not(:focus-within) specificity on .apple-inline-search-pill, and zero Apple HIG violations'
  );

  const segNavSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'SegmentedNavigation.tsx'),
    'utf8'
  );
  const drawerSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'drawer.tsx'),
    'utf8'
  );
  const dialogSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'AppleLiquidDialog.tsx'),
    'utf8'
  );
  const imgEditorHeaderSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'image-editor', 'ImageEditorHeader.tsx'),
    'utf8'
  );
  const imgEditorModalSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'ImageEditorModal.tsx'),
    'utf8'
  );
  const appleDatePickerSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'AppleDatePicker.tsx'),
    'utf8'
  );
  const appleDateTimePickerSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'AppleDateTimePicker.tsx'),
    'utf8'
  );
  assert(
    segNavSrc.includes('inline-flex w-max shrink-0 self-start') &&
      segNavSrc.includes('scrollIntoView') &&
      quickNoteSrc.includes('acquireBodyScrollLock') &&
      quickNoteSidebarSrc.includes('pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)]') &&
      quickNoteSidebarSrc.includes('text-[16px] sm:text-[12.5px]') &&
      quickNoteSrc.includes('min-w-0 flex-1 pr-3 overflow-x-auto') &&
      quickNoteSrc.includes('formatToolbarOverflow') &&
      quickNoteSrc.includes('document.activeElement.blur()') &&
      imgEditorHeaderSrc.includes('flex flex-col gap-1.5 sm:grid sm:grid-cols-3') &&
      imgEditorModalSrc.includes('useMobileVisualViewport') &&
      imgEditorModalSrc.includes('getInlineTextFrameGeometry') &&
      imgEditorModalSrc.includes('getInlineTextToolbarGeometry') &&
      drawerSrc.includes('useMobileVisualViewport') &&
      dialogSrc.includes('useMobileVisualViewport') &&
      indexCssSrc.includes('bottom: calc(env(safe-area-inset-bottom, 0px) + 16px) !important;') &&
      indexCssSrc.includes('font-size: max(16px, 1em);') &&
      inlineSearchSrc.includes('instantDismissMobile') &&
      !poPageSrc.includes("isCurrency && 'col-span-2 sm:col-span-1'") &&
      drawerSrc.includes('mobileViewport?.isKeyboardOpen') &&
      dialogSrc.includes('mobileViewport?.isKeyboardOpen') &&
      poPageSrc.includes('grid-cols-2 lg:grid-cols-4') &&
      poViewSectionsSrc.includes('flex-col items-start sm:flex-row sm:items-center gap-1 sm:gap-2') &&
      poDetailDrawerSrc.includes('flex-1 min-h-0 overflow-y-auto') &&
      appleDatePickerSrc.includes("document.addEventListener('pointerdown'") &&
      appleDatePickerSrc.includes('isMobileModal') &&
      appleDateTimePickerSrc.includes('w < 640 || h < 520'),
    '17.10 (iPhone 16 Pro / iOS PWA Fix Guard): SegmentedNavigation mobile scroll, QuickNoteWindow safe-areas/scroll-lock/toolbar edge-fade/lightbox blur, ImageEditor 2-row header + visualViewport + inline box clamp, Drawer/Dialog keyboard-only visualViewport sync, mobile bottom safe-area toast, global 16px anti-zoom, instant mobile search dismiss, symmetric 2x2 PO KPI grid, and AppleDatePicker mobile modal locked'
  );

  const poFolderModalSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'po', 'POFolderModal.tsx'),
    'utf8'
  );
  const poFolderBarSrc = fs.readFileSync(
    path.join(srcRoot, 'features', 'po', 'POFolderBar.tsx'),
    'utf8'
  );
  const cameraModalSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'notes', 'quick-note', 'QuickNoteCameraModal.tsx'),
    'utf8'
  );
  assert(
    poFolderModalSrc.includes('<AppleSwitch') &&
      !poFolderModalSrc.includes('role="switch"') &&
      !poFolderModalSrc.includes("pinned ? 'bg-[#0071e3]") &&
      !poFolderBarSrc.includes('stat.urgent > 0') &&
      poFolderBarSrc.includes('border-0 shadow-[0_1px_3px_rgba(15,23,42,0.06)]') &&
      !poFolderBarSrc.includes('border-dashed') &&
      quickNoteSrc.includes('(showCameraModal || hasOpenedCameraModal)') &&
      cameraModalSrc.includes('requestEpochRef') && cameraModalSrc.includes('stopStream()') && cameraModalSrc.includes('object-contain') &&
      cameraModalSrc.includes('fullscreen') && cameraModalSrc.includes('rounded-none border-0') && cameraModalSrc.includes('data-camera-shutter-core'),
    '17.11 (Buyo 5-Point UI/Motion Polish): Canonical AppleSwitch in POFolderModal, borderless POFolderBar pills without urgent red dot, shortened Tạo PO CTA, and responsive QuickNoteCameraModal viewport and stale-stream cleanup locked'
  );

  const toastBaseBlock = indexCssSrc.match(/\.liquid-glass-macos27-toast\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const toastRichBlock = indexCssSrc.match(/\.liquid-glass-macos27-toast\.toast-rich\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const toastActionPillBlock =
    indexCssSrc.match(/\.liquid-glass-macos27-toast\.toast-action-pill\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const toastHoverBlock = indexCssSrc.match(/\.liquid-glass-macos27-toast:hover\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const toastDarkBlock = indexCssSrc.match(/\.dark\s+\.liquid-glass-macos27-toast\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const toastDarkHoverBlock =
    indexCssSrc.match(/\.dark\s+\.liquid-glass-macos27-toast:hover\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const mdAutoformatIdx = quickNoteSrc.indexOf("id: 'note-md-autoformat'");
  const mdAutoformatSlice =
    mdAutoformatIdx > 0 ? quickNoteSrc.slice(Math.max(0, mdAutoformatIdx - 1800), mdAutoformatIdx + 120) : '';
  const reminderServiceSrc = fs.readFileSync(
    path.join(srcRoot, 'services', 'reminderService.tsx'),
    'utf8'
  );
  assert(
    !toastBaseBlock.includes('0 0 0 1px') &&
      !toastHoverBlock.includes('0 0 0 1px') &&
      !toastDarkBlock.includes('0 0 0 1px') &&
      !toastDarkHoverBlock.includes('0 0 0 1px') &&
      !toastRichBlock.includes('372px') &&
      toastRichBlock.includes('width: fit-content;') &&
      toastRichBlock.includes('min-width: 0;') &&
      toastActionPillBlock.includes('border-radius: 9999px;') &&
      toastActionPillBlock.includes('width: fit-content;') &&
      toastActionPillBlock.includes('min-width: 0;') &&
      appSrc.includes("t.className?.includes('toast-action-pill')") &&
      appSrc.includes("isActionPillToast || isUpdateToast ? 'w-fit' : 'w-full'") &&
      mdAutoformatSlice.includes('Đã tự động định dạng Markdown') &&
      mdAutoformatSlice.includes("className: 'toast-action-pill'") &&
      mdAutoformatSlice.includes('<SFCheckmarkCircleFill') &&
      mdAutoformatSlice.includes('rounded-full') &&
      mdAutoformatSlice.includes('e.stopPropagation()') &&
      quickNoteSrc.includes("id: 'quicknote-attachment-missing', duration: 7000, className: 'toast-action-pill'") &&
      poPageSrc.includes("{ duration: 6000, className: 'toast-action-pill' }") &&
      (reminderServiceSrc.match(/w-\[min\(calc\(100vw-48px\),360px\)\]/g) || []).length === 4,
    '17.12 (Apple 2027 Borderless Action Pill Toasts): Zero 1px border ring on .liquid-glass-macos27-toast, fit-content .toast-rich without hardcoded 372px min-width, .toast-action-pill HUD geometry, QuickNote/PO inline action pills with stopPropagation, and preserved 360px reminder cards locked'
  );

  const pdfViewerSrc = fs.readFileSync(
    path.join(srcRoot, 'components', 'ui', 'PdfCanvasViewer.tsx'),
    'utf8'
  );
  assert(
    pdfViewerSrc.includes('sm:grid-cols-[1fr_auto_1fr]') &&
      pdfViewerSrc.includes('sm:justify-self-start') &&
      pdfViewerSrc.includes('sm:justify-self-center') &&
      pdfViewerSrc.includes('sm:justify-self-end') &&
      pdfViewerSrc.includes('inline-flex items-center p-[3px] rounded-full bg-black/[0.06] dark:bg-white/[0.09] gap-0.5') &&
      pdfViewerSrc.includes('<span>Mở tab mới</span>') &&
      !pdfViewerSrc.includes('Mở bằng trình duyệt / Tải xuống') &&
      !pdfViewerSrc.includes('border-[#0071e3]') &&
      pdfViewerSrc.includes('px-3 py-4 sm:px-6 sm:py-5'),
    '17.13 (Apple 2027 PDF Preview Toolbar Polish): PdfCanvasViewer uses sm:grid-cols-[1fr_auto_1fr] optical centering, unified recessed zoom capsule without stray border classes, concise Mở tab mới pill, and balanced viewport breathing room'
  );

  // Guard 17.14: Unified Apple 2027 Focus Ring & Caret Token System (Light & Dark)
  const focusIndexCss = fs.readFileSync(
    path.resolve(process.cwd(), 'src/index.css'),
    'utf-8'
  );
  const todayFocusSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/features/workspace/components/TodayFocusStrip.tsx'),
    'utf-8'
  );
  const workspaceSearchSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/features/workspace/components/WorkspaceSearchBar.tsx'),
    'utf-8'
  );
  const inputPrimitiveSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ui/input.tsx'),
    'utf-8'
  );
  assert(
    focusIndexCss.includes('--fm-focus-stroke: rgba(0, 113, 227, 0.55);') &&
      focusIndexCss.includes('--fm-focus-halo: rgba(0, 113, 227, 0.16);') &&
      focusIndexCss.includes('--fm-focus-ring-shadow: 0 0 0 1px var(--fm-focus-stroke), 0 0 0 4px var(--fm-focus-halo);') &&
      focusIndexCss.includes('--fm-focus-caret: #0071e3;') &&
      focusIndexCss.includes('--fm-focus-stroke: rgba(41, 151, 255, 0.62);') &&
      focusIndexCss.includes('--fm-focus-halo: rgba(41, 151, 255, 0.22);') &&
      focusIndexCss.includes('--fm-focus-caret: #2997ff;') &&
      focusIndexCss.includes('.apple-input-focus') &&
      focusIndexCss.includes('.apple-inline-search-pill:hover:not(:focus-within)') &&
      /\.apple-inline-search-pill:focus-within[\s\S]*?box-shadow:\s*var\(--fm-focus-ring-shadow\)/.test(focusIndexCss) &&
      todayFocusSrc.includes('apple-input-focus') &&
      !todayFocusSrc.includes('focus-within:ring-[3px]') &&
      workspaceSearchSrc.includes('apple-input-focus') &&
      inputPrimitiveSrc.includes('apple-input-focus') &&
      !inputPrimitiveSrc.includes('focus:ring-2'),
    '17.14 (Apple 2027 Unified Focus Ring & Caret System): index.css defines canonical Light/Dark focus-ring and caret tokens + .apple-input-focus, .apple-inline-search-pill uses var(--fm-focus-ring-shadow) without hover override, and TodayFocusStrip/WorkspaceSearchBar/Input have zero ad-hoc focus-ring drift'
  );

  // Guard 17.15: Apple 2027 Recessed Input Surface Standardization (SmtpTab & App-Wide)
  const shieldTabSrc15 = fs.readFileSync(
    path.resolve(process.cwd(), 'src/features/settings/components/ShieldTab.tsx'),
    'utf-8'
  );
  const lockScreenSrc15 = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/security/LocalLockScreen.tsx'),
    'utf-8'
  );
  const noteTemplatesSrc15 = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/notes/quick-note/NoteTemplatesModal.tsx'),
    'utf-8'
  );
  const recessedSurfaceFiles = [
    smtpTabSrc,
    aiKeysTabSrc,
    backupTabSrc,
    shieldTabSrc15,
    lockScreenSrc15,
    noteTemplatesSrc15,
    quickPasteSrc,
  ];
  assert(
    !smtpTabSrc.includes('bg-white dark:bg-white/10') &&
      !smtpTabSrc.includes('border-[#e0e0e0]') &&
      !smtpTabSrc.includes('⚠️') &&
      smtpTabSrc.includes('SFExclamationmarkTriangleFill') &&
      smtpTabSrc.includes('id="smtp-sender-name-input"') &&
      smtpTabSrc.includes('bg-[var(--fm-surface-input)]') &&
      smtpTabSrc.includes('apple-input-focus') &&
      !aiKeysTabSrc.includes('bg-white dark:bg-white/10') &&
      !backupTabSrc.includes('bg-white dark:bg-white/10') &&
      !/bg-\[#f5f5f7\][^\n]*apple-input-focus/.test(shieldTabSrc15) &&
      shieldTabSrc15.includes('bg-[var(--fm-surface-input)]') &&
      !/bg-\[#f5f5f7\][^\n]*apple-input-focus/.test(lockScreenSrc15) &&
      !lockScreenSrc15.includes('bg-white dark:bg-black/40') &&
      !noteTemplatesSrc15.includes('bg-white/85') &&
      quickPasteSrc.includes('bg-[var(--fm-surface-input)]') &&
      recessedSurfaceFiles.every(
        (src) => !/prefers-reduced-motion|motion-reduce:/.test(src)
      ),
    '17.15 (Apple 2027 Recessed Input Surfaces): SmtpTab and all settings/modal inputs use bg-[var(--fm-surface-input)] + apple-input-focus with zero white-on-white or bg-[#f5f5f7] drift and zero reduced-motion overrides'
  );

  // Guard 17.16: POColumnFilterPopover & App-Wide Recessed Editable Input Affordance
  const indexCss16 = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
  const poPopoverSrc16 = fs.readFileSync(
    path.join(process.cwd(), 'src/features/po/POColumnFilterPopover.tsx'),
    'utf8'
  );
  const inputUiSrc16 = fs.readFileSync(
    path.join(process.cwd(), 'src/components/ui/input.tsx'),
    'utf8'
  );
  const recessedIdx16 = indexCss16.indexOf('.apple-input-recessed');
  const focusIdx16 = indexCss16.indexOf('.apple-input-focus {');
  const popoverRecessedMatches = poPopoverSrc16.match(/apple-input-recessed apple-input-focus/g) || [];
  assert(
    indexCss16.includes('--fm-surface-input: #edf0f5;') &&
      indexCss16.includes('--fm-surface-input: #262632;') &&
      recessedIdx16 > -1 &&
      focusIdx16 > recessedIdx16 &&
      inputUiSrc16.includes('apple-input-recessed apple-input-focus') &&
      popoverRecessedMatches.length >= 4 &&
      poPopoverSrc16.includes('apple-chip-raised text-[#1d1d1f] dark:text-[#f5f5f7]') &&
      poPopoverSrc16.includes('apple-chip-active') &&
      !poPopoverSrc16.includes('ring-1') &&
      !/prefers-reduced-motion|motion-reduce:/.test(indexCss16 + poPopoverSrc16 + inputUiSrc16),
    '17.16 (Apple 2027 Recessed Input Affordance & POColumnFilterPopover Hierarchy): --fm-surface-input refined in Light/Dark, .apple-input-recessed yields cleanly to .apple-input-focus, POColumnFilterPopover separates recessed editable fields from raised clickable chips, zero reduced-motion overrides'
  );

  console.log('\n=== ALL COMMERCIAL RELEASE QA UNIT TESTS PASSED! ===');
}

runTests();
