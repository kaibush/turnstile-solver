#!/usr/bin/env python3
"""Embed a small, licensed CJK font subset for the API manual.

Requires fonttools and brotli. The default source is Debian's fonts-noto-cjk.
"""
import argparse
import base64
import io
import re
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

parser = argparse.ArgumentParser()
parser.add_argument('--font', default='/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')
parser.add_argument('--font-number', type=int, default=2)
parser.add_argument('--bold-font', default='/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc')
parser.add_argument('--license', default='/usr/share/doc/fonts-noto-cjk/copyright')
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
page = root / 'apps/api/src/routes/solverDocs.html'
html = page.read_text()
html = re.sub(r'<!-- CJK FONT LICENSE BEGIN[\s\S]*?CJK FONT LICENSE END -->\n?', '', html)
html = re.sub(r'/\* CJK FONT BEGIN \*/[\s\S]*?/\* CJK FONT END \*/\n?', '', html)
license_source = Path(args.license).read_text()
license_text = license_source.split('\nLicense: SIL-1.1\n', 1)[1].split('\nLicense: GPL-3+', 1)[0]
license_text = '\n'.join('' if line.strip() == '.' else line.removeprefix(' ') for line in license_text.splitlines())
characters = set(html)
css = '/* CJK FONT BEGIN */\n'
notices = set()
total_bytes = 0
for source, weight, style in [(args.font, 400, 'Regular'), (args.bold_font, 700, 'Bold')]:
    font = TTFont(source, fontNumber=args.font_number)
    notices.add(font['name'].getDebugName(0) or '')
    options = subset.Options()
    options.name_IDs = ['*']
    options.name_languages = ['*']
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes={ord(char) for char in characters})
    subsetter.subset(font)
    for entry in font['name'].names:
        names = {1: 'Capsolver Docs CJK', 2: style, 3: 'Capsolver Docs CJK subset ' + style,
                 4: 'Capsolver Docs CJK ' + style, 6: 'CapsolverDocsCJK-' + style,
                 16: 'Capsolver Docs CJK', 17: style}
        if entry.nameID in names:
            entry.string = names[entry.nameID].encode(entry.getEncoding())
    missing = {ord(char) for char in characters if '\u4e00' <= char <= '\u9fff'} - set(font.getBestCmap())
    assert not missing, f'Missing Chinese glyphs: {missing}'
    font.flavor = 'woff2'
    output = io.BytesIO()
    font.save(output)
    total_bytes += len(output.getvalue())
    encoded = base64.b64encode(output.getvalue()).decode('ascii')
    css += ('@font-face{font-family:"Capsolver CJK";font-style:normal;font-weight:' + str(weight) + ';'
            'font-display:swap;src:url(data:font/woff2;base64,' + encoded + ') format("woff2")}\n')
css += '/* CJK FONT END */\n'
copyright_notice = '\n'.join(sorted(notices))
html = html.replace('<style>\n', '<style>\n' + css, 1)
license_header = '<!-- CJK FONT LICENSE BEGIN\n' + copyright_notice + '\n\n' + license_text + '\nCJK FONT LICENSE END -->\n'
assert '-->' not in copyright_notice + license_text
html = html.replace('<head>\n', '<head>\n' + license_header, 1)
page.write_text(html)
print('Embedded CJK font subset:', total_bytes, 'bytes;', len(characters), 'characters')
