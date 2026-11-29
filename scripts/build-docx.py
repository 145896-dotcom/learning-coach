#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Reusable Markdown -> DOCX converter (python-docx only, no other deps).

Designed for the delivery documents of the learning-coach project, but kept
generic: it handles the Markdown subset actually used by those docs.

Supported Markdown:
  - ATX headings ``#`` .. ``######`` (mapped to Word Heading 1-6 so that the
    PDF keeps a navigable outline/bookmark tree)
  - plain paragraphs (hard-wrapped lines are re-joined)
  - unordered lists ``-`` / ``*`` / ``+`` and ordered lists ``1.`` / ``1)``
    (nested by leading indentation; rendered with manual markers so numbering
    never leaks across separate lists as Word's auto-numbering does)
  - GFM pipe tables -> editable Word tables (header repeat, zebra rows)
  - fenced code blocks ``` ``` (monospace font, light background, box border)
  - block quotes ``>`` (left accent bar + light background)
  - thematic breaks ``---`` / ``***`` / ``___`` (thin rule)
  - inline: ``**bold**``, ```code```, ``[label](url)``, backslash escapes

Layout defaults:
  A4 portrait, 2.2 cm margins, Microsoft YaHei body at 10.5 pt, 1.35 line
  spacing, header with document title, footer with "page / total" fields.

Usage:
  python scripts/build-docx.py IN.md OUT.docx
  python scripts/build-docx.py IN.md OUT.docx --pdf
  python scripts/build-docx.py docs/a.md docs/a.docx --pdf --body-size 10.5

Options:
  --pdf            also convert the DOCX to PDF with LibreOffice (headless,
                   isolated user profile; output next to the DOCX)
  --pdf-dir DIR    output directory for the PDF (default: DOCX directory)
  --soffice PATH   LibreOffice executable (auto-detected on Windows by default)
  --font NAME      East-Asian + Latin body font (default: Microsoft YaHei)
  --body-size PT   body font size in points (default: 10.5)
  --title TEXT     override the document title used in the page header
  --verify         reopen the generated DOCX and print a structural summary
  --quiet          suppress progress output
"""

from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    from docx import Document
    from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor
except ImportError as exc:  # pragma: no cover - dependency hint only
    sys.exit(
        "python-docx is required to build DOCX files.\n"
        "This machine's bundled Python already provides it:\n"
        r"  C:\Users\cmdxz\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
        "\nOriginal error: %s" % exc
    )


# --------------------------------------------------------------------------- #
# Configuration and palette
# --------------------------------------------------------------------------- #

BODY_FONT = "Microsoft YaHei"      # "微软雅黑"; covers CJK + most symbols
CODE_FONT = "Consolas"             # Latin monospace; CJK falls back to body font
PAGE_WIDTH_CM = 21.0
PAGE_HEIGHT_CM = 29.7
MARGIN_CM = 2.2

COLOR_TITLE = RGBColor(0x17, 0x36, 0x5D)      # deep navy
COLOR_H2 = RGBColor(0x1F, 0x4E, 0x79)         # medium navy
COLOR_H3 = RGBColor(0x2E, 0x5C, 0x8A)
COLOR_H4 = RGBColor(0x33, 0x3D, 0x4A)
COLOR_SUBTITLE = RGBColor(0x4A, 0x55, 0x68)
COLOR_BODY = RGBColor(0x1A, 0x1A, 0x1A)
COLOR_MUTED = RGBColor(0x80, 0x86, 0x90)
COLOR_INLINE_CODE = RGBColor(0x2F, 0x54, 0x96)
COLOR_QUOTE = RGBColor(0x33, 0x3D, 0x4A)
COLOR_TABLE_HEADER_TEXT = RGBColor(0xFF, 0xFF, 0xFF)
COLOR_LINK = RGBColor(0x1F, 0x4E, 0x79)

FILL_CODE = "F5F7FA"
FILL_QUOTE = "F1F5FB"
FILL_TABLE_HEADER = "1F3864"
FILL_TABLE_ZEBRA = "F5F8FC"
COLOR_RULE = "D0D7DE"
COLOR_TABLE_BORDER = "CBD3DD"
COLOR_ACCENT = "4472C4"

# Mutable runtime configuration set by main() so helpers stay callable.
CFG = {"font": BODY_FONT, "body_size": 10.5}


# --------------------------------------------------------------------------- #
# Low-level OOXML helpers
# --------------------------------------------------------------------------- #

# Child order of w:pPr as required by the schema (used for safe insertion).
_PPR_AFTER_PBDR = (
    "w:shd", "w:tabs", "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap",
    "w:overflowPunct", "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN",
    "w:bidi", "w:adjustRightInd", "w:snapToGrid", "w:spacing", "w:ind",
    "w:contextualSpacing", "w:mirrorIndents", "w:suppressOverlap", "w:jc",
    "w:textDirection", "w:textAlignment", "w:textboxTightWrap",
    "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr",
    "w:pPrChange",
)
_PPR_AFTER_SHD = _PPR_AFTER_PBDR[1:]

# Child order of w:rPr after w:rFonts.
_RPR_AFTER_RFONTS = (
    "w:b", "w:bCs", "w:i", "w:iCs", "w:caps", "w:smallCaps", "w:strike",
    "w:dstrike", "w:outline", "w:shadow", "w:emboss", "w:imprint",
    "w:noProof", "w:snapToGrid", "w:vanish", "w:webHidden", "w:color",
    "w:spacing", "w:w", "w:kern", "w:position", "w:sz", "w:szCs",
    "w:highlight", "w:u", "w:effect", "w:bdr", "w:shd", "w:fitText",
    "w:vertAlign", "w:rtl", "w:cs", "w:em", "w:lang", "w:eastAsianLayout",
    "w:specVanish", "w:oMath",
)

# Child order of w:tcPr after w:tcW (used when shading cells).
_TCPR_AFTER_SHD = (
    "w:noWrap", "w:tcMar", "w:textDirection", "w:tcFitText", "w:vAlign",
    "w:hideMark", "w:headers", "w:cellIns", "w:cellDel", "w:cellMerge",
    "w:tcPrChange",
)


def _set_style_font(style, font_name: str) -> None:
    """Force ascii/hAnsi/eastAsia/cs fonts of a paragraph style."""
    rpr = style.element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.insert_element_before(rfonts, *_RPR_AFTER_RFONTS)
    for attr in ("w:ascii", "w:hAnsi", "w:eastAsia", "w:cs"):
        rfonts.set(qn(attr), font_name)


def _set_run_font(run, latin_font: str, ea_font: str) -> None:
    """Force ascii/hAnsi + eastAsia fonts on one run (python-docx sets ascii only)."""
    run.font.name = latin_font
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.get_or_add_rFonts()
    for attr in ("w:ascii", "w:hAnsi", "w:cs"):
        rfonts.set(qn(attr), latin_font)
    rfonts.set(qn("w:eastAsia"), ea_font)


def _style_run(run, size_pt: float, *, bold: bool = False, color=None,
               latin_font: str = BODY_FONT, ea_font: str = BODY_FONT,
               mono: bool = False) -> None:
    _set_run_font(run, latin_font, ea_font)
    run.font.size = Pt(size_pt)
    if bold:
        run.bold = True
    if color is not None:
        run.font.color.rgb = color
    if mono:
        run.font.no_proof = True


def _shade_paragraph(paragraph, fill: str) -> None:
    ppr = paragraph._p.get_or_add_pPr()
    old = ppr.find(qn("w:shd"))
    if old is not None:
        ppr.remove(old)
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    ppr.insert_element_before(shd, *_PPR_AFTER_SHD)


def set_paragraph_borders(paragraph, *, top=None, left=None, bottom=None,
                          right=None) -> None:
    """Add paragraph borders. Each spec is (val, size_eighths, color, space_pt)."""
    ppr = paragraph._p.get_or_add_pPr()
    old = ppr.find(qn("w:pBdr"))
    if old is not None:
        ppr.remove(old)
    bdr = OxmlElement("w:pBdr")
    for edge, spec in (("top", top), ("left", left), ("bottom", bottom),
                       ("right", right)):
        if spec is None:
            continue
        val, size, color, space = spec
        el = OxmlElement("w:" + edge)
        el.set(qn("w:val"), val)
        el.set(qn("w:sz"), str(size))
        el.set(qn("w:space"), str(space))
        el.set(qn("w:color"), color)
        bdr.append(el)
    ppr.insert_element_before(bdr, *_PPR_AFTER_PBDR)


def _shade_cell(cell, fill: str) -> None:
    tcpr = cell._tc.get_or_add_tcPr()
    old = tcpr.find(qn("w:shd"))
    if old is not None:
        tcpr.remove(old)
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    tcpr.insert_element_before(shd, *_TCPR_AFTER_SHD)


def _ensure_tblpr_child(tblpr, tag: str, successors):
    el = tblpr.find(qn(tag))
    if el is not None:
        return el
    el = OxmlElement(tag)
    tblpr.insert_element_before(el, *successors)
    return el


def _set_table_borders(table) -> None:
    tblpr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement("w:" + edge)
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), "4")
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), COLOR_TABLE_BORDER)
        borders.append(el)
    old = tblpr.find(qn("w:tblBorders"))
    if old is not None:
        tblpr.remove(old)
    tblpr.insert_element_before(
        borders, "w:shd", "w:tblLayout", "w:tblCellMar", "w:tblLook",
        "w:tblCaption", "w:tblDescription",
    )


def _set_table_cell_margins(table) -> None:
    tblpr = table._tbl.tblPr
    old = tblpr.find(qn("w:tblCellMar"))
    if old is not None:
        tblpr.remove(old)
    mar = OxmlElement("w:tblCellMar")
    for edge, width in (("top", "30"), ("left", "70"), ("bottom", "30"),
                        ("right", "70")):
        el = OxmlElement("w:" + edge)
        el.set(qn("w:w"), width)
        el.set(qn("w:type"), "dxa")
        mar.append(el)
    tblpr.insert_element_before(
        mar, "w:tblLook", "w:tblCaption", "w:tblDescription"
    )


def _set_table_width_pct(table) -> None:
    tblpr = table._tbl.tblPr
    tblw = tblpr.find(qn("w:tblW"))
    if tblw is None:
        tblw = OxmlElement("w:tblW")
        tblpr.insert_element_before(
            tblw, "w:jc", "w:tblCellSpacing", "w:tblInd", "w:tblBorders",
            "w:shd", "w:tblLayout", "w:tblCellMar", "w:tblLook",
            "w:tblCaption", "w:tblDescription",
        )
    tblw.set(qn("w:type"), "pct")
    tblw.set(qn("w:w"), "5000")


def _mark_row_properties(row, *, header: bool) -> None:
    trpr = row._tr.get_or_add_trPr()
    cant = OxmlElement("w:cantSplit")
    trpr.append(cant)
    if header:
        tbl_header = OxmlElement("w:tblHeader")
        trpr.append(tbl_header)


def _add_field(paragraph, instruction: str, placeholder: str, *,
               size_pt: float, color) -> None:
    """Insert a Word field (PAGE / NUMPAGES) using the complex field form."""
    def _run(text=None, fld_type=None, instr=None):
        run = paragraph.add_run()
        _set_run_font(run, CFG["font"], CFG["font"])
        run.font.size = Pt(size_pt)
        run.font.color.rgb = color
        if fld_type:
            fc = OxmlElement("w:fldChar")
            fc.set(qn("w:fldCharType"), fld_type)
            run._r.append(fc)
        if instr is not None:
            it = OxmlElement("w:instrText")
            it.set(qn("xml:space"), "preserve")
            it.text = instr
            run._r.append(it)
        if text is not None:
            t = OxmlElement("w:t")
            t.set(qn("xml:space"), "preserve")
            t.text = text
            run._r.append(t)

    _run(fld_type="begin")
    _run(instr=" %s " % instruction)
    _run(fld_type="separate")
    _run(text=placeholder)
    _run(fld_type="end")


# --------------------------------------------------------------------------- #
# Inline Markdown parsing
# --------------------------------------------------------------------------- #

LINK_RE = re.compile(r"\[([^\]]+)\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
ESCAPABLE = "\\`*_{}[]()#+-.!|>"


def parse_inline(text: str, bold: bool = False) -> list:
    """Split inline Markdown into styled tokens.

    Returns a list of dicts: {text, bold, mono, link}.
    Handles **bold**, `code`, [label](url) and backslash escapes. Bold content
    is re-parsed so ``**`code`**`` works.
    """
    tokens: list = []
    buffer: list = []

    def flush():
        if buffer:
            tokens.append({"text": "".join(buffer), "bold": bold,
                           "mono": False, "link": None})
            buffer.clear()

    i, n = 0, len(text)
    while i < n:
        if text.startswith("**", i):
            j = text.find("**", i + 2)
            if j > i + 2:
                flush()
                tokens.extend(parse_inline(text[i + 2:j], bold=True))
                i = j + 2
                continue
        if text[i] == "`":
            j = text.find("`", i + 1)
            if j != -1:
                flush()
                tokens.append({"text": text[i + 1:j], "bold": bold,
                               "mono": True, "link": None})
                i = j + 1
                continue
        if text[i] == "[":
            m = LINK_RE.match(text, i)
            if m:
                flush()
                tokens.append({"text": m.group(1), "bold": bold,
                               "mono": False, "link": m.group(2)})
                i = m.end()
                continue
        if text[i] == "\\" and i + 1 < n and text[i + 1] in ESCAPABLE:
            buffer.append(text[i + 1])
            i += 2
            continue
        buffer.append(text[i])
        i += 1
    flush()
    return tokens


def add_inline(paragraph, text: str, size_pt: float, *, bold: bool = False,
               color=None) -> None:
    """Append inline-formatted runs to a paragraph."""
    body_font = CFG["font"]
    mono_size = max(size_pt - 0.5, 7.5)
    for tok in parse_inline(text, bold=bold):
        if not tok["text"]:
            continue
        run = paragraph.add_run(tok["text"])
        if tok["mono"]:
            _style_run(run, mono_size, bold=tok["bold"],
                       color=COLOR_INLINE_CODE, latin_font=CODE_FONT,
                       ea_font=body_font, mono=True)
        else:
            run_color = color if color is not None else COLOR_BODY
            if tok["link"]:
                run.font.underline = True
                run_color = COLOR_LINK
            _style_run(run, size_pt, bold=tok["bold"], color=run_color,
                       latin_font=body_font, ea_font=body_font)


# --------------------------------------------------------------------------- #
# Block-level Markdown parsing
# --------------------------------------------------------------------------- #

HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*$")
LIST_RE = re.compile(r"^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$")
HR_RE = re.compile(r"^\s*([-*_])(?:\s*\1){2,}\s*$")
BOLD_ONLY_RE = re.compile(r"^\*\*(.+?)\*\*$")
FENCE_RE = re.compile(r"^\s*```")
SEP_CELL_RE = re.compile(r"^:?-{1,}:?$")


def split_table_row(line: str) -> list:
    """Split one GFM table row into stripped cells (handles escaped pipes)."""
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith("\\|"):
        s = s[:-1]
    cells, buf, i = [], [], 0
    while i < len(s):
        ch = s[i]
        if ch == "\\" and i + 1 < len(s) and s[i + 1] == "|":
            buf.append("|")
            i += 2
            continue
        if ch == "|":
            cells.append("".join(buf).strip())
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    cells.append("".join(buf).strip())
    return cells


def _is_separator_row(cells) -> bool:
    return bool(cells) and all(SEP_CELL_RE.match(c.replace(" ", "")) for c in cells)


def _is_block_start(line: str) -> bool:
    s = line.strip()
    if not s:
        return True
    return bool(
        FENCE_RE.match(line)
        or HEADING_RE.match(s)
        or LIST_RE.match(line)
        or HR_RE.match(s)
        or s.startswith("|")
        or s.startswith(">")
    )


def _join_wrapped_lines(lines) -> str:
    """Join hard-wrapped source lines back into one paragraph."""
    out = ""
    for line in lines:
        piece = line.strip()
        if not out:
            out = piece
            continue
        prev = out[-1]
        nxt = piece[0]
        # No space between CJK characters; a space otherwise (Latin words).
        if _is_cjk(prev) or _is_cjk(nxt):
            out += piece
        else:
            out += " " + piece
    return out


def _is_cjk(ch: str) -> bool:
    code = ord(ch)
    return (
        0x3040 <= code <= 0x30FF      # kana
        or 0x3400 <= code <= 0x4DBF   # CJK ext A
        or 0x4E00 <= code <= 0x9FFF   # CJK unified
        or 0xF900 <= code <= 0xFAFF   # compatibility
        or 0xFF00 <= code <= 0xFFEF   # full-width forms
        or 0x3000 <= code <= 0x303F   # CJK punctuation
    )


def parse_markdown(text: str) -> list:
    """Parse Markdown into a list of block tuples."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    if text.startswith("\ufeff"):
        text = text[1:]
    lines = text.split("\n")
    blocks: list = []
    i, n = 0, len(lines)
    while i < n:
        line = lines[i]
        s = line.strip()
        if not s:
            i += 1
            continue

        # fenced code block
        if FENCE_RE.match(line):
            i += 1
            code_lines = []
            while i < n and not FENCE_RE.match(lines[i]):
                code_lines.append(lines[i].rstrip())
                i += 1
            if i < n:
                i += 1  # closing fence
            while code_lines and not code_lines[-1]:
                code_lines.pop()
            while code_lines and not code_lines[0]:
                code_lines.pop(0)
            blocks.append(("code", "\n".join(code_lines)))
            continue

        # ATX heading
        m = HEADING_RE.match(s)
        if m:
            heading_text = re.sub(r"\s+#+\s*$", "", m.group(2)).strip()
            blocks.append(("heading", len(m.group(1)), heading_text))
            i += 1
            continue

        # thematic break
        if HR_RE.match(s):
            blocks.append(("hr",))
            i += 1
            continue

        # pipe table
        if s.startswith("|"):
            raw_rows = []
            while i < n and lines[i].strip().startswith("|"):
                raw_rows.append(lines[i])
                i += 1
            rows = [split_table_row(r) for r in raw_rows]
            rows = [r for r in rows if not _is_separator_row(r)]
            if rows:
                blocks.append(("table", rows))
            continue

        # block quote
        if s.startswith(">"):
            quote_lines = []
            while i < n and lines[i].strip().startswith(">"):
                content = lines[i].strip()[1:]
                if content.startswith(" "):
                    content = content[1:]
                quote_lines.append(content.strip())
                i += 1
            blocks.append(("quote", _join_wrapped_lines(quote_lines)))
            continue

        # list item
        m = LIST_RE.match(line)
        if m:
            indent = len(m.group(1).replace("\t", "    "))
            level = min(indent // 2, 3)
            marker = m.group(2)
            body = m.group(3).strip()
            if marker[0].isdigit():
                number = str(int(re.match(r"\d+", marker).group(0)))
                blocks.append(("ordered", level, number, body))
            else:
                blocks.append(("bullet", level, body))
            i += 1
            continue

        # paragraph (possibly hard-wrapped over several lines)
        para_lines = [s]
        i += 1
        while i < n and lines[i].strip() and not _is_block_start(lines[i]):
            para_lines.append(lines[i])
            i += 1
        joined = _join_wrapped_lines(para_lines)
        bold_only = BOLD_ONLY_RE.match(joined)
        if bold_only:
            blocks.append(("boldpara", bold_only.group(1)))
        else:
            blocks.append(("para", joined))

    return blocks


# --------------------------------------------------------------------------- #
# DOCX rendering
# --------------------------------------------------------------------------- #

HEADING_SIZES = {1: 20.0, 2: 15.5, 3: 12.5, 4: 11.5, 5: 11.0, 6: 10.5}
HEADING_COLORS = {1: COLOR_TITLE, 2: COLOR_H2, 3: COLOR_H3, 4: COLOR_H4,
                  5: COLOR_H4, 6: COLOR_H4}
HEADING_BEFORE = {1: 6, 2: 16, 3: 12, 4: 10, 5: 8, 6: 6}
HEADING_AFTER = {1: 10, 2: 8, 3: 6, 4: 4, 5: 4, 6: 4}


def configure_document(doc) -> None:
    body_font = CFG["font"]
    section = doc.sections[0]
    section.page_width = Cm(PAGE_WIDTH_CM)
    section.page_height = Cm(PAGE_HEIGHT_CM)
    section.top_margin = Cm(MARGIN_CM)
    section.bottom_margin = Cm(MARGIN_CM)
    section.left_margin = Cm(MARGIN_CM)
    section.right_margin = Cm(MARGIN_CM)
    section.header_distance = Cm(1.1)
    section.footer_distance = Cm(1.1)

    normal = doc.styles["Normal"]
    _set_style_font(normal, body_font)
    normal.font.size = Pt(CFG["body_size"])
    normal.font.color.rgb = COLOR_BODY
    pf = normal.paragraph_format
    pf.space_before = Pt(0)
    pf.space_after = Pt(4)
    pf.line_spacing = 1.35

    for level in range(1, 7):
        try:
            style = doc.styles["Heading %d" % level]
        except KeyError:
            continue
        _set_style_font(style, body_font)
        style.font.size = Pt(HEADING_SIZES[level])
        style.font.bold = True
        style.font.italic = False
        style.font.color.rgb = HEADING_COLORS[level]
        try:
            style.paragraph_format.keep_with_next = True
        except Exception:
            pass


def add_header_footer(doc, title: str) -> None:
    body_font = CFG["font"]
    section = doc.sections[0]

    header = section.header
    header.is_linked_to_previous = False
    hp = header.paragraphs[0]
    hp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    hp.paragraph_format.space_before = Pt(0)
    hp.paragraph_format.space_after = Pt(2)
    run = hp.add_run(title)
    _style_run(run, 8.5, color=COLOR_MUTED, latin_font=body_font,
               ea_font=body_font)
    set_paragraph_borders(hp, bottom=("single", 4, "D6DCE4", 0))

    footer = section.footer
    footer.is_linked_to_previous = False
    fp = footer.paragraphs[0]
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    fp.paragraph_format.space_before = Pt(2)
    fp.paragraph_format.space_after = Pt(0)
    set_paragraph_borders(fp, top=("single", 4, "D6DCE4", 0))

    def label(text):
        r = fp.add_run(text)
        _style_run(r, 9.0, color=COLOR_MUTED, latin_font=body_font,
                   ea_font=body_font)

    label("第 ")
    _add_field(fp, "PAGE", "1", size_pt=9.0, color=COLOR_MUTED)
    label(" 页 / 共 ")
    _add_field(fp, "NUMPAGES", "1", size_pt=9.0, color=COLOR_MUTED)
    label(" 页")


def add_heading_block(doc, level: int, text: str) -> None:
    size = HEADING_SIZES[level]
    color = HEADING_COLORS[level]
    try:
        paragraph = doc.add_paragraph(style="Heading %d" % level)
    except KeyError:
        paragraph = doc.add_paragraph()
    pf = paragraph.paragraph_format
    pf.space_before = Pt(HEADING_BEFORE[level])
    pf.space_after = Pt(HEADING_AFTER[level])
    pf.line_spacing = 1.15
    pf.keep_with_next = True
    if level == 1:
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        pf.space_before = Pt(10)
        pf.space_after = Pt(4)
    add_inline(paragraph, text, size, bold=True, color=color)
    if level == 2:
        set_paragraph_borders(paragraph, bottom=("single", 6, "B4C6E7", 3))


def add_subtitle_block(doc, text: str) -> None:
    body_font = CFG["font"]
    paragraph = doc.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pf = paragraph.paragraph_format
    pf.space_before = Pt(2)
    pf.space_after = Pt(18)
    pf.line_spacing = 1.2
    pf.keep_with_next = True
    for tok in parse_inline(text):
        run = paragraph.add_run(tok["text"])
        _style_run(run, 14.0, bold=False, color=COLOR_SUBTITLE,
                   latin_font=body_font, ea_font=body_font)


def add_paragraph_block(doc, text: str, *, bold: bool = False) -> None:
    paragraph = doc.add_paragraph()
    pf = paragraph.paragraph_format
    pf.space_before = Pt(10 if bold else 0)
    pf.space_after = Pt(4)
    pf.line_spacing = 1.35
    paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
    size = CFG["body_size"]
    if bold:
        add_inline(paragraph, text, size, bold=True, color=COLOR_H3)
    else:
        add_inline(paragraph, text, size)


def add_list_block(doc, marker: str, text: str, level: int) -> None:
    size = CFG["body_size"]
    paragraph = doc.add_paragraph()
    pf = paragraph.paragraph_format
    left = 0.75 + 0.55 * level
    pf.left_indent = Cm(left)
    pf.first_line_indent = Cm(-0.45)
    pf.space_before = Pt(0)
    pf.space_after = Pt(2)
    pf.line_spacing = 1.3
    pf.tab_stops.add_tab_stop(Cm(left))
    marker_run = paragraph.add_run(marker + "\t")
    _style_run(marker_run, size, color=COLOR_MUTED, latin_font=CFG["font"],
               ea_font=CFG["font"])
    add_inline(paragraph, text, size)


def add_quote_block(doc, text: str) -> None:
    paragraph = doc.add_paragraph()
    pf = paragraph.paragraph_format
    pf.left_indent = Cm(0.45)
    pf.right_indent = Cm(0.25)
    pf.space_before = Pt(6)
    pf.space_after = Pt(8)
    pf.line_spacing = 1.3
    _shade_paragraph(paragraph, FILL_QUOTE)
    set_paragraph_borders(paragraph, left=("single", 18, COLOR_ACCENT, 8))
    add_inline(paragraph, text, CFG["body_size"] - 0.5, color=COLOR_QUOTE)


def add_code_block(doc, code: str) -> None:
    body_font = CFG["font"]
    paragraph = doc.add_paragraph()
    pf = paragraph.paragraph_format
    pf.left_indent = Cm(0.2)
    pf.right_indent = Cm(0.2)
    pf.space_before = Pt(4)
    pf.space_after = Pt(10)
    pf.line_spacing = 1.05
    _shade_paragraph(paragraph, FILL_CODE)
    set_paragraph_borders(
        paragraph,
        top=("single", 4, "D9DEE5", 4),
        left=("single", 4, "D9DEE5", 4),
        bottom=("single", 4, "D9DEE5", 4),
        right=("single", 4, "D9DEE5", 4),
    )
    code_size = 9.0
    lines = code.split("\n")
    for idx, line in enumerate(lines):
        if idx:
            breaker = paragraph.add_run()
            breaker.add_break()
        if line:
            run = paragraph.add_run(line)
            _style_run(run, code_size, color=COLOR_BODY, latin_font=CODE_FONT,
                       ea_font=body_font, mono=True)


def add_hr_block(doc) -> None:
    paragraph = doc.add_paragraph()
    pf = paragraph.paragraph_format
    pf.space_before = Pt(2)
    pf.space_after = Pt(6)
    pf.line_spacing = Pt(2)
    set_paragraph_borders(paragraph, bottom=("single", 6, "C9D3DF", 1))


def add_spacer(doc) -> None:
    paragraph = doc.add_paragraph()
    pf = paragraph.paragraph_format
    pf.space_before = Pt(0)
    pf.space_after = Pt(6)
    pf.line_spacing = Pt(2)


def _display_width(text: str) -> int:
    """Approximate display width: CJK counts as 2, ASCII as 1."""
    width = 0
    for ch in text:
        width += 2 if ord(ch) > 0x2E7F else 1
    return width


def _column_widths(rows, ncols: int, avail_cm: float) -> list:
    widths_scores = []
    for col in range(ncols):
        values = [_display_width(r[col]) if col < len(r) else 0 for r in rows]
        header = values[0] if values else 0
        data = values[1:] or values
        data.sort()
        p80 = data[min(len(data) - 1, int(len(data) * 0.8))] if data else 0
        score = max(header, 3.0 + 0.6 * p80, 5.0)
        widths_scores.append(min(score, 42.0))

    min_cm = max(1.2, avail_cm / ncols * 0.5)
    total = sum(widths_scores) or 1.0
    widths = [avail_cm * score / total for score in widths_scores]

    for _ in range(4):
        overflow = 0.0
        for idx in range(ncols):
            if widths[idx] < min_cm:
                overflow += min_cm - widths[idx]
                widths[idx] = min_cm
        if overflow <= 1e-6:
            break
        flexible = [idx for idx in range(ncols) if widths[idx] > min_cm]
        pool = sum(widths[idx] for idx in flexible) or 1.0
        for idx in flexible:
            widths[idx] -= overflow * widths[idx] / pool
    # final safety clamp
    total = sum(widths) or 1.0
    return [avail_cm * value / total for value in widths]


def _table_font_size(ncols: int) -> float:
    body = CFG["body_size"]
    if ncols <= 2:
        return body - 1.0
    if ncols <= 3:
        return body - 1.5
    if ncols == 4:
        return body - 2.0
    return body - 2.3


def add_table_block(doc, rows) -> None:
    if not rows:
        return
    ncols = max(len(r) for r in rows)
    if ncols == 0:
        return
    normalized = []
    for row in rows:
        padded = list(row) + [""] * (ncols - len(row))
        normalized.append(padded[:ncols])

    header, data = normalized[0], normalized[1:]
    avail_cm = PAGE_WIDTH_CM - 2 * MARGIN_CM
    col_widths = _column_widths(normalized, ncols, avail_cm)
    font_size = _table_font_size(ncols)

    table = doc.add_table(rows=0, cols=ncols)
    try:
        table.style = "Table Grid"
    except KeyError:
        pass
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    _set_table_width_pct(table)
    _set_table_borders(table)
    _set_table_cell_margins(table)

    for col_idx, width_cm in enumerate(col_widths):
        table.columns[col_idx].width = Cm(width_cm)

    all_rows = [header] + data
    for row_idx, cells in enumerate(all_rows):
        row = table.add_row()
        _mark_row_properties(row, header=(row_idx == 0))
        for col_idx, value in enumerate(cells):
            cell = row.cells[col_idx]
            cell.width = Cm(col_widths[col_idx])
            if row_idx == 0:
                _shade_cell(cell, FILL_TABLE_HEADER)
                cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            else:
                if row_idx % 2 == 0:
                    _shade_cell(cell, FILL_TABLE_ZEBRA)
                cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
            paragraph = cell.paragraphs[0]
            pf = paragraph.paragraph_format
            pf.space_before = Pt(1)
            pf.space_after = Pt(1)
            pf.line_spacing = 1.1
            paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
            if row_idx == 0:
                add_inline(paragraph, value, font_size, bold=True,
                           color=COLOR_TABLE_HEADER_TEXT)
            elif ncols == 2:
                # Label column in two-column tables reads better bold.
                add_inline(paragraph, value, font_size,
                           bold=(col_idx == 0))
            else:
                add_inline(paragraph, value, font_size)
    add_spacer(doc)


def render_blocks(doc, blocks) -> None:
    prev = None
    for block in blocks:
        kind = block[0]
        if kind == "heading":
            level, text = block[1], block[2]
            is_subtitle = (
                prev is not None
                and prev[0] == "heading"
                and prev[1] == 1
                and level == 2
            )
            if is_subtitle:
                add_subtitle_block(doc, text)
            else:
                add_heading_block(doc, level, text)
        elif kind == "para":
            add_paragraph_block(doc, block[1])
        elif kind == "boldpara":
            add_paragraph_block(doc, block[1], bold=True)
        elif kind == "bullet":
            level, text = block[1], block[2]
            marker = "\u2022" if level == 0 else ("\u2013" if level == 1 else "\u00b7")
            add_list_block(doc, marker, text, level)
        elif kind == "ordered":
            level, number, text = block[1], block[2], block[3]
            add_list_block(doc, number + ".", text, level)
        elif kind == "table":
            add_table_block(doc, block[1])
        elif kind == "code":
            add_code_block(doc, block[1])
        elif kind == "quote":
            add_quote_block(doc, block[1])
        elif kind == "hr":
            add_hr_block(doc)
        prev = block


# --------------------------------------------------------------------------- #
# PDF conversion (LibreOffice, headless)
# --------------------------------------------------------------------------- #

SOFFICE_CANDIDATES = (
    r"C:\Program Files\LibreOffice\program\soffice.exe",
    r"C:\Program Files\LibreOffice\program\soffice.com",
    r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
)


def find_soffice(explicit: str | None) -> Path:
    if explicit:
        path = Path(explicit)
        if not path.exists():
            raise SystemExit("LibreOffice executable not found: %s" % path)
        return path
    for candidate in SOFFICE_CANDIDATES:
        if Path(candidate).exists():
            return Path(candidate)
    found = shutil.which("soffice") or shutil.which("libreoffice")
    if found:
        return Path(found)
    raise SystemExit(
        "LibreOffice not found; pass --soffice with the full path to soffice.exe"
    )


def convert_to_pdf(docx_path: Path, out_dir: Path, soffice: Path,
                   timeout: int = 300) -> Path:
    docx_path = docx_path.resolve()
    out_dir = out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    profile_dir = Path(tempfile.mkdtemp(prefix="lo-profile-builddocx-"))
    cmd = [
        str(soffice),
        "--headless",
        "--norestore",
        "--nolockcheck",
        "--nofirststartwizard",
        "-env:UserInstallation=%s" % profile_dir.resolve().as_uri(),
        "--convert-to",
        "pdf:writer_pdf_Export",
        "--outdir",
        str(out_dir),
        str(docx_path),
    ]
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(docx_path.parent),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
        )
    finally:
        shutil.rmtree(profile_dir, ignore_errors=True)
    pdf_path = out_dir / (docx_path.stem + ".pdf")
    if not pdf_path.exists() or pdf_path.stat().st_size == 0:
        # soffice may emit console output in the local ANSI code page; decode
        # defensively so the error report itself never crashes the script.
        stdout = (proc.stdout or b"").decode("utf-8", errors="replace")
        stderr = (proc.stderr or b"").decode("utf-8", errors="replace")
        raise SystemExit(
            "LibreOffice PDF conversion failed (exit %s).\nstdout: %s\nstderr: %s"
            % (proc.returncode, stdout.strip(), stderr.strip())
        )
    return pdf_path


# --------------------------------------------------------------------------- #
# Verification
# --------------------------------------------------------------------------- #

def pdf_page_count(pdf_path: Path):
    try:
        from pypdf import PdfReader
    except ImportError:
        return None
    try:
        return len(PdfReader(str(pdf_path)).pages)
    except Exception:
        return None


def verify_outputs(docx_path: Path, pdf_path: Path | None) -> dict:
    doc = Document(str(docx_path))
    paragraphs = len(doc.paragraphs)
    tables = len(doc.tables)
    table_rows = sum(len(table.rows) for table in doc.tables)
    text_chars = sum(len(p.text) for p in doc.paragraphs)
    info = {
        "paragraphs": paragraphs,
        "tables": tables,
        "table_rows": table_rows,
        "paragraph_chars": text_chars,
        "docx_size": docx_path.stat().st_size,
        "pdf_size": pdf_path.stat().st_size if pdf_path else None,
        "pdf_pages": pdf_page_count(pdf_path) if pdf_path else None,
    }
    return info


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #

def build(md_path: Path, docx_path: Path, *, title: str | None = None) -> list:
    if not md_path.exists():
        raise SystemExit("Markdown file not found: %s" % md_path)
    if md_path.suffix.lower() not in (".md", ".markdown"):
        raise SystemExit("Input does not look like Markdown: %s" % md_path)
    if docx_path.suffix.lower() != ".docx":
        raise SystemExit("Output path must end with .docx: %s" % docx_path)

    text = md_path.read_text(encoding="utf-8")
    blocks = parse_markdown(text)
    if not blocks:
        raise SystemExit("No Markdown content parsed from %s" % md_path)

    doc = Document()
    configure_document(doc)

    doc_title = title
    if not doc_title:
        for block in blocks:
            if block[0] == "heading" and block[1] == 1:
                doc_title = block[2]
                break
        if not doc_title:
            doc_title = md_path.stem

    add_header_footer(doc, doc_title)
    render_blocks(doc, blocks)

    # Page number fields should show the real total; the stored placeholder is
    # replaced by Word/LibreOffice when opening or exporting, so nothing else
    # is needed here.

    props = doc.core_properties
    props.title = doc_title
    props.subject = "learning-coach project delivery document"
    props.author = "learning-coach 项目组"
    props.last_modified_by = "learning-coach 项目组"
    props.keywords = "learning-coach;方案;交付;DOCX;PDF"
    props.comments = "由 scripts/build-docx.py 从 Markdown 源生成"

    docx_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(docx_path))
    return blocks


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        description="Convert a Markdown document to DOCX (optionally PDF).",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument("input", help="input Markdown file (.md)")
    parser.add_argument("output", help="output DOCX file (.docx)")
    parser.add_argument("--pdf", action="store_true",
                        help="also convert to PDF via LibreOffice")
    parser.add_argument("--pdf-dir", default=None,
                        help="PDF output directory (default: DOCX directory)")
    parser.add_argument("--soffice", default=None,
                        help="path to soffice.exe")
    parser.add_argument("--font", default=BODY_FONT,
                        help="body font (Latin + East Asian)")
    parser.add_argument("--body-size", type=float, default=10.5,
                        help="body font size in pt")
    parser.add_argument("--title", default=None,
                        help="override document title used in the page header")
    parser.add_argument("--verify", action="store_true",
                        help="reopen the DOCX/PDF and print a summary")
    parser.add_argument("--quiet", action="store_true", help="suppress progress")
    args = parser.parse_args(argv)

    CFG["font"] = args.font
    CFG["body_size"] = args.body_size

    md_path = Path(args.input)
    docx_path = Path(args.output)

    blocks = build(md_path, docx_path, title=args.title)
    if not args.quiet:
        print("DOCX written: %s (%d bytes, %d blocks)"
              % (docx_path, docx_path.stat().st_size, len(blocks)))

    pdf_path = None
    if args.pdf:
        soffice = find_soffice(args.soffice)
        out_dir = Path(args.pdf_dir) if args.pdf_dir else docx_path.parent
        if not args.quiet:
            print("Converting to PDF ...")
        pdf_path = convert_to_pdf(docx_path, out_dir, soffice)
        print("PDF written: %s (%d bytes)"
              % (pdf_path, pdf_path.stat().st_size))

    if args.verify:
        info = verify_outputs(docx_path, pdf_path)
        print("VERIFY paragraphs=%d tables=%d table_rows=%d chars=%d"
              % (info["paragraphs"], info["tables"], info["table_rows"],
                 info["paragraph_chars"]))
        print("VERIFY docx_bytes=%d" % info["docx_size"])
        if info["pdf_size"] is not None:
            print("VERIFY pdf_bytes=%d pdf_pages=%s"
                  % (info["pdf_size"], info["pdf_pages"]))

    return 0


if __name__ == "__main__":
    sys.exit(main())
