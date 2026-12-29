/* 엑셀(.xlsx) 내보내기: 초기 데이터 표와 같은 형식
 * 행 = 항목(영역별 색) + 소계(전기료·수도료·난방비·일반관리비) + 합계, 열 = 월(24.1월 …)
 * 외부 라이브러리 없이 XML을 만들어 무압축 ZIP으로 묶습니다. 소계·합계는 엑셀 수식으로 넣습니다. */
'use strict';
const XlsxExport = (() => {
  const enc = new TextEncoder();
  const xe = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));

  /* ---------- ZIP (무압축) ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for(let n = 0; n < 256; n++){ let c = n; for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for(let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files){
    const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const parts = [], central = []; let offset = 0;
    for(const f of files){
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
      h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((a, b) => a + b.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }

  /* ---------- 스타일 ---------- */
  // 원본 표 색상
  const FILLS = {hdr: 'FFD966', gen: 'E2EFDA', water: 'DDEBF7', elec: 'FFF2CC', heat: 'FCE4D6', s_elec: 'FFD966', s_water: '9BC2E6', s_heat: 'F4B183', s_gen: 'A9D08E', total: 'FFD966'};
  const KEYS = Object.keys(FILLS);
  const BOLD = new Set(['hdr', 's_elec', 's_water', 's_heat', 's_gen', 'total']);
  const sid = (key, kind) => 1 + KEYS.indexOf(key) * 2 + (kind === 'num' ? 1 : 0);   // cellXfs 번호
  function stylesXml(){
    const fills = KEYS.map(k => `<fill><patternFill patternType="solid"><fgColor rgb="FF${FILLS[k]}"/><bgColor indexed="64"/></patternFill></fill>`).join('');
    const xfs = KEYS.map((k, i) => {
      const font = BOLD.has(k) ? 1 : 0, fill = 2 + i;
      return `<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
             `<xf numFmtId="164" fontId="${font}" fillId="${fill}" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0;[Red]\\-#,##0"/></numFmts>
<fonts count="2"><font><sz val="10"/><name val="맑은 고딕"/><family val="2"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/><family val="2"/></font></fonts>
<fills count="${2 + KEYS.length}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills}</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF808080"/></left><right style="thin"><color rgb="FF808080"/></right><top style="thin"><color rgb="FF808080"/></top><bottom style="thin"><color rgb="FF808080"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${1 + KEYS.length * 2}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${xfs}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  }

  /* ---------- 시트 ---------- */
  const colName = n => { let s = ''; n++; while(n > 0){ const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
  // 원본 표의 항목 표기 (단위 포함)
  const LABEL = {'세대전기료': '세대전기료(Kwh)', '세대수도료': '세대수도료(㎥)', '세대난방비': '세대난방비(Mwh)', '온수사용료': '온수사용료(급탕비, ㎥)'};
  function build(state, groupOf){
    const months = Object.keys(state.months).sort();
    const known = state.items.map(i => i.name);
    const extra = []; months.forEach(k => Object.keys(state.months[k].vals).forEach(n => { if(!known.includes(n) && !extra.includes(n)) extra.push(n); }));
    let names = known.concat(extra);
    // 값이 한 번도 없는 기타조정 항목은 빼고, 기타조정은 소계 바로 위로
    const val = (n, k) => state.months[k].vals[n] || 0;
    const used = n => months.some(k => val(n, k));
    names = names.filter(n => !/^기타조정/.test(n) || used(n));
    names = names.filter(n => !/^기타조정/.test(n)).concat(names.filter(n => /^기타조정/.test(n)));

    const rows = [], rowOf = {};
    const cell = (c, r, s, v, f) => {
      const ref = colName(c) + r;
      if(typeof v === 'number' || f) return `<c r="${ref}" s="${s}">${f ? `<f>${f}</f>` : ''}<v>${v || 0}</v></c>`;
      return `<c r="${ref}" s="${s}" t="inlineStr"><is><t>${xe(v)}</t></is></c>`;
    };
    // 1행: 머리글
    rows.push(`<row r="1" ht="18" customHeight="1">${cell(0, 1, sid('hdr', 'txt'), '구분')}${months.map((k, i) => { const [y, m] = k.split('-'); return cell(i + 1, 1, sid('hdr', 'txt'), `${y.slice(2)}.${+m}월`); }).join('')}</row>`);
    let r = 2;
    names.forEach(n => {
      const g = groupOf(n); rowOf[n] = r;
      rows.push(`<row r="${r}">${cell(0, r, sid(g, 'txt'), LABEL[n] || n)}${months.map((k, i) => cell(i + 1, r, sid(g, 'num'), val(n, k))).join('')}</row>`);
      r++;
    });
    // 소계(원본 표 순서: 전기료, 수도료, 난방비, 일반관리비) + 합계
    const SUBS = [['elec', '소계(전기료)'], ['water', '소계(수도료)'], ['heat', '소계(난방비)'], ['gen', '소계(일반관리비)']];
    const subRow = {};
    SUBS.forEach(([g, title]) => {
      subRow[g] = r;
      const members = names.filter(n => groupOf(n) === g);
      rows.push(`<row r="${r}">${cell(0, r, sid('s_' + g, 'txt'), title)}${months.map((k, i) => {
        const col = colName(i + 1), v = members.reduce((a, n) => a + val(n, k), 0);
        const f = members.length ? `SUM(${members.map(n => col + rowOf[n]).join(',')})` : '0';
        return cell(i + 1, r, sid('s_' + g, 'num'), v, f);
      }).join('')}</row>`);
      r++;
    });
    rows.push(`<row r="${r}">${cell(0, r, sid('total', 'txt'), '합계')}${months.map((k, i) => {
      const col = colName(i + 1), v = names.reduce((a, n) => a + val(n, k), 0);
      return cell(i + 1, r, sid('total', 'num'), v, SUBS.map(([g]) => col + subRow[g]).join('+'));
    }).join('')}</row>`);

    const lastCol = colName(months.length);
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:${lastCol}${r}"/>
<sheetViews><sheetView workbookViewId="0" zoomScale="100"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="B2" sqref="B2"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="16.5"/>
<cols><col min="1" max="1" width="22" customWidth="1"/><col min="2" max="${months.length + 1}" width="9.6" customWidth="1"/></cols>
<sheetData>${rows.join('')}</sheetData>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup orientation="landscape" paperSize="9" fitToHeight="0"/>
</worksheet>`;
    const files = [
      {name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`},
      {name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`},
      {name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xe(state.title || '아파트 관리비')}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>`},
      {name: 'docProps/app.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>우리집 관리비</Application></Properties>`},
      {name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets><sheet name="관리비" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`},
      {name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`},
      {name: 'xl/styles.xml', data: stylesXml()},
      {name: 'xl/worksheets/sheet1.xml', data: sheet},
    ];
    const first = months[0], last = months[months.length - 1];
    return {blob: zip(files), filename: `아파트관리비_${first.replace('-', '.')}-${last.replace('-', '.')}.xlsx`, months: months.length, rows: names.length};
  }
  return {build};
})();
window.XlsxExport = XlsxExport;
