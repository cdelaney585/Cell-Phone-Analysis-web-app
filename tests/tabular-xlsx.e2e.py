"""Fictional offline XLSX adapter + picker regression. Run: py tests/tabular-xlsx.e2e.py"""
import base64
import functools
import hashlib
import io
import threading
import zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
CT = 'http://schemas.openxmlformats.org/package/2006/content-types'
MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'


def fixture(date1904=False, expanded=False, name='xlsx', worksheets=None):
    sheets = worksheets or [
        ('Calls &amp; Notes', '''<row r="1"><c r="A1" t="inlineStr"><is><t>Identifier</t></is></c><c r="B1" t="inlineStr"><is><t>Timestamp</t></is></c><c r="C1" t="inlineStr"><is><t>Notes</t></is></c></row>
          <row r="2"><c r="A2" t="inlineStr"><is><t xml:space="preserve"> 00123 </t></is></c><c r="B2" s="2"><v>''' + ('44197.5' if date1904 else '45659.5') + '''</v></c><c r="C2" t="inlineStr"><is><t>&lt;img src=\"https://invalid.invalid/fictional\"&gt;</t></is></c></row>
          <row r="4"><c r="A4" s="1"><v>7</v></c><c r="B4" t="inlineStr"><is><t>2025-01-02T12:10:00-06:00</t></is></c></row>'''),
        ('Tower Inventory', '''<row r="1"><c r="A1" t="inlineStr"><is><t>Sector</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>0008</t></is></c></row>'''),
        ('Bad formulas', '''<row r="1"><c r="A1" t="inlineStr"><is><t>ID</t></is></c></row><row r="2"><c r="A2"><f>1+1</f><v>42</v></c></row>
          <row r="3"><c r="A3"><f t="shared" si="2"/></c></row>''')]
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', f'''<Types xmlns="{CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
          <Override PartName="/xl/workbook.xml" ContentType="{MIME}sheet.main+xml"/>
          <Override PartName="/xl/styles.xml" ContentType="{MIME}styles+xml"/>''' + ''.join(
            f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="{MIME}worksheet+xml"/>' for i in range(1, len(sheets) + 1)) + '</Types>')
        z.writestr('_rels/.rels', f'<Relationships xmlns="{PKG}"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr('xl/workbook.xml', f'<workbook xmlns="{MAIN}" xmlns:r="{REL}"><workbookPr date1904="{int(date1904)}"/><sheets>' + ''.join(
            f'<sheet name="{sheet}" sheetId="{i}" r:id="rId{i}"/>' for i, (sheet, _) in enumerate(sheets, 1)) + '</sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', f'<Relationships xmlns="{PKG}">' + ''.join(
            f'<Relationship Id="rId{i}" Type="{REL}/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in range(1, len(sheets) + 1)) +
            f'<Relationship Id="rIdStyles" Type="{REL}/styles" Target="styles.xml"/></Relationships>')
        z.writestr('xl/styles.xml', f'''<styleSheet xmlns="{MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="000000"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts>
          <cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/></cellXfs></styleSheet>''')
        for i, (_, xml) in enumerate(sheets, 1):
            z.writestr(f'xl/worksheets/sheet{i}.xml', f'<worksheet xmlns="{MAIN}"><sheetData>{xml}</sheetData></worksheet>')
        if expanded:
            z.writestr('xl/oversized.xml', ' ' * 16_000_001)
    return {'name': 'fictional.' + name, 'data': base64.b64encode(out.getvalue()).decode()}


def one_cell(cell):
    return [('Test', '<row r="1"><c r="A1" t="inlineStr"><is><t>ID</t></is></c></row>' + cell)]


def main():
    hashes = {'sheetjs-0.20.3.mjs': '1a0fb062ee9781b13f6687371b202aaefc53b6ce55b530c027e01f9c087b77db',
              'zipjs-2.28.0.mjs': 'b2d3c6f7e5986fa226ebf72e09672c5787b8ad74b9897d2ed5c85c75e21e6afd'}
    for name, expected in hashes.items():
        assert hashlib.sha256((ROOT / 'modules/vendor/tabular-xlsx' / name).read_bytes()).hexdigest() == expected
    server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(SimpleHTTPRequestHandler, directory=str(ROOT)))
    with server, sync_playwright() as p:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        edge = Path('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
        browser = p.chromium.launch(executable_path=str(edge) if edge.exists() else None)
        page = browser.new_page(service_workers='block')
        origin = f'http://127.0.0.1:{server.server_port}'
        external = []

        def route(request):
            url = request.request.url
            if not url.startswith(origin + '/'):
                external.append(url)
                request.abort()
            elif url == origin + '/fictional-test':
                request.fulfill(content_type='text/html', body='<main></main>', headers={
                    'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'none'; style-src 'unsafe-inline'"})
            else:
                request.continue_()

        page.route('**/*', route)
        page.goto(origin + '/fictional-test')
        page.evaluate('''async () => {
          window.adapter = await import('/modules/tabular-input.js');
          window.makeFile = ({name, data}) => new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name);
        }''')
        result = page.evaluate('''async data => {
          const book = await adapter.openXlsxWorkbook(makeFile(data));
          const error = fn => { try { fn(); } catch (e) { return e.message; } };
          return [book.sheets.map(s => s.name), book.readWorksheet('Calls & Notes'), book.readWorksheet('Tower Inventory'),
                  error(() => book.readWorksheet()), error(() => book.readWorksheet('Bad formulas'))];
        }''', fixture())
        sheets, calls, towers, explicit, formulas = result
        assert sheets == ['Calls & Notes', 'Tower Inventory', 'Bad formulas']
        assert calls['dateSystem'] == '1900'
        assert calls['rows'][0]['Timestamp'] == '2025-01-02 12:00:00.000'
        assert calls['rows'][1]['Timestamp'] == '2025-01-02T12:10:00-06:00'
        assert calls['rowNumbers'] == [2, 4]
        assert calls['rows'][0]['Identifier'] == '00123' and calls['originals'][0][0] == ' 00123 '
        assert calls['rows'][1]['Identifier'] == '000007' and calls['numericColumns'] == ['Identifier']
        assert calls['warnings'] and towers['rows'][0]['Sector'] == '0008'
        assert 'Explicitly select' in explicit and '2 formula cells (A2, A3)' in formulas
        other = page.evaluate("async data => (await adapter.openXlsxWorkbook(makeFile(data))).readWorksheet('Calls & Notes')", fixture(date1904=True))
        assert other['dateSystem'] == '1904' and other['rows'][0]['Timestamp'] == calls['rows'][0]['Timestamp']
        generated = page.evaluate('''async () => {
          const xlsx = await import('/modules/vendor/tabular-xlsx/sheetjs-0.20.3.mjs');
          const workbook = xlsx.utils.book_new();
          xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([['Invented sector'], ['0009']]), 'Fictional');
          const bytes = xlsx.write(workbook, { type: 'array', bookType: 'xlsx', bookSST: true });
          const book = await adapter.openXlsxWorkbook(new File([bytes], 'generated.XLSX'));
          try { return book.readWorksheet('Fictional').rows; }
          catch (e) { throw new Error(e.cause?.stack ?? e.message); }
        }''')
        assert generated == [{'Invented sector': '0009'}]
        for payload, expected in [
            (fixture(expanded=True), 'expanded size limit'),
            (fixture(name='csv'), 'ending in .xlsx'),
            ({'name': 'renamed.xlsx', 'data': 'aWQKMTIzCg=='}, 'not a readable'),
            (fixture(worksheets=one_cell('<row r="50002"><c r="A50002"><v>1</v></c></row>')), 'row past 50001'),
            (fixture(worksheets=one_cell('<row r="2"><c r="DY2"><v>1</v></c></row>')), 'supported bounds'),
            (fixture(worksheets=one_cell('<row r="2"><c r="A2" s="2"><v>60.5</v></c></row>')), 'fictitious'),
            (fixture(worksheets=one_cell('<row r="2"><c r="A2"><v>1bad</v></c></row>')), 'invalid numeric'),
            (fixture(worksheets=one_cell('<row r="2"><c r="A2"><v>1</v></c><c r="A2"><v>2</v></c></row>')), 'duplicated'),
            (fixture(worksheets=one_cell('<row r="2"><c r="A2"><x:f xmlns:x="urn:fictional"/><v>2</v></c></row>')), 'formula cell'),
        ]:
            actual = page.evaluate('''async data => {
              try { (await adapter.openXlsxWorkbook(makeFile(data))).readWorksheet('Test'); }
              catch (e) { return e.message; } }''', payload)
            assert expected in actual, (expected, actual)
        page.evaluate('''data => { window.pending = adapter.chooseXlsxWorksheet(document.querySelector('main'), makeFile(data), {roleLabel: 'calls'}); }''', fixture())
        picker = page.locator('[data-xlsx-worksheet-picker]')
        confirm = picker.get_by_role('button', name='Use this worksheet')
        confirm.wait_for()
        assert confirm.is_disabled()
        picker.get_by_role('combobox').select_option(label='Bad formulas')
        assert confirm.is_disabled() and 'formula cells' in picker.get_by_role('status').inner_text()
        picker.get_by_role('combobox').select_option(label='Calls & Notes')
        assert picker.get_by_text('<img src="https://invalid.invalid/fictional">', exact=True).count() == 1
        assert picker.locator('img').count() == 0
        confirm.click()
        assert page.evaluate('async () => (await pending).worksheet') == 'Calls & Notes'
        assert picker.count() == 0
        page.evaluate('''data => { window.pending = adapter.chooseXlsxWorksheet(document.querySelector('main'), makeFile(data)); }''', fixture())
        picker.get_by_role('button', name='Cancel').click()
        assert page.evaluate('async () => await pending') is None and picker.count() == 0
        assert '8 MB' in page.evaluate('''async () => {
          try { await adapter.openXlsxWorkbook(new File([new Uint8Array(8000001)], 'large.xlsx')); }
          catch (e) { return e.message; }
        }''')
        page.evaluate('''data => { window.ctrl = new AbortController(); window.pending = adapter.chooseXlsxWorksheet(document.querySelector('main'), makeFile(data), {signal: ctrl.signal}); }''', fixture())
        picker.wait_for()
        page.evaluate('ctrl.abort()')
        assert page.evaluate('async () => await pending') is None and picker.count() == 0
        assert not external, external
        browser.close()
        server.shutdown()
    print('XLSX adapter + worksheet picker: passed')


if __name__ == '__main__':
    main()
