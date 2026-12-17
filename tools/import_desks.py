"""Extract only seat IDs and relative grid positions from the four approved layouts."""
import json
from pathlib import Path
import re
import sys
from openpyxl import load_workbook


root = Path(__file__).resolve().parents[1]/'.local'
workbook = load_workbook(sys.argv[1], data_only=True)
desks = {}
for sheet, building, level in [('C8楼4F工位图',8,4),('C8楼2F工位图',8,2),('C5-2',5,2),('C5-4',5,4)]:
    page = workbook[sheet]
    if page['A1'].value != f'C{building}楼{level}F工位图':
        raise ValueError('Check the source sheet')
    floor = f'c{building}-f{level}'
    pattern = rf'[A-F]8{level}[0-9]{{3}}' if building==8 else rf'{level}[EW][0-9]{{4}}'
    for row in page.rows:
        for cell in row:
            code = str(cell.value).strip().upper()
            if not re.fullmatch(pattern,code):
                continue
            record = desks.setdefault(code,dict(floor=floor,cells=[]))
            if record['floor']!=floor:
                raise ValueError('Desk code matches multiple floors')
            record['cells'].append([cell.column,cell.row])
    items = [r for r in desks.values() if r['floor']==floor]
    print(floor,len(items),'unique codes,',sum(len(r['cells'])>1 for r in items),'ambiguous')
    if not items:
        raise ValueError('No desk IDs')
for folder in (root, root/'community'):
    folder.mkdir(exist_ok=True, parents=True)
    temp = folder/'desks.json.tmp'
    temp.write_text(json.dumps(desks,sort_keys=True),encoding='utf-8')
    temp.replace(folder/'desks.json')
