"""Builds the Word version of the developer docs (the same content as /docs and /docs/reference).

Needs python-docx (pip install python-docx). From apps/dashboard:
    node --no-warnings scripts/export-api-docs.mts > docs.json
    python scripts/api-docs-docx.py docs.json ../../docs/handbook/API_WEBHOOKS_SDK_GUIDE.docx
"""
import json
import re
import sys
from datetime import date

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor, Cm

BODY = "Calibri"
HEAD = "Arial"
MONO = "Consolas"
MUTED = RGBColor(0x55, 0x5B, 0x66)


def shade(element, fill):
    props = element.get_or_add_tcPr() if element.tag.endswith("}tc") else element.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    props.append(shd)


def inline(paragraph, text, size=None):
    """**bold** and `code`, as on the web page."""
    for part in re.split(r"(\*\*[^*]+\*\*|`[^`]+`)", text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**"):
            run = paragraph.add_run(part[2:-2])
            run.bold = True
        elif part.startswith("`") and part.endswith("`"):
            run = paragraph.add_run(part[1:-1])
            run.font.name = MONO
            run.font.size = Pt((size or 11) - 1.5)
        else:
            run = paragraph.add_run(part)
        if size and not (part.startswith("`")):
            run.font.size = Pt(size)


def styles(doc):
    normal = doc.styles["Normal"]
    normal.font.name = BODY
    normal.font.size = Pt(11)
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.line_spacing = 1.15
    for name, size, before, after in (("Title", 28, 0, 6), ("Heading 1", 18, 18, 8), ("Heading 2", 14, 14, 6), ("Heading 3", 11.5, 12, 4)):
        s = doc.styles[name]
        s.font.name = HEAD
        s.font.size = Pt(size)
        s.font.bold = True
        s.font.color.rgb = RGBColor(0x11, 0x18, 0x27)
        s.paragraph_format.space_before = Pt(before)
        s.paragraph_format.space_after = Pt(after)
        s.paragraph_format.keep_with_next = True


def code(doc, title, text):
    label = doc.add_paragraph()
    run = label.add_run(title)
    run.font.size = Pt(8.5)
    run.font.color.rgb = MUTED
    label.paragraph_format.space_after = Pt(0)
    label.paragraph_format.keep_with_next = True
    lines = text.split("\n")
    for i, line in enumerate(lines):
        p = doc.add_paragraph()
        r = p.add_run(line if line else " ")
        r.font.name = MONO
        r.font.size = Pt(8.5)
        shade(p._p, "F3F4F6")
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.line_spacing = 1.0
        p.paragraph_format.left_indent = Cm(0.2)
        if i < len(lines) - 1:
            p.paragraph_format.keep_with_next = True
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def table(doc, head, rows, widths):
    t = doc.add_table(rows=1, cols=len(head))
    t.style = "Table Grid"
    t.autofit = False
    t.alignment = WD_TABLE_ALIGNMENT.LEFT
    for i, h in enumerate(head):
        cell = t.rows[0].cells[i]
        cell.text = ""
        inline(cell.paragraphs[0], f"**{h}**", 9.5)
        shade(cell._tc, "E5E7EB")
    for row in rows:
        cells = t.add_row().cells
        for i, value in enumerate(row):
            cells[i].text = ""
            inline(cells[i].paragraphs[0], value, 9.5)
    for row in t.rows:
        for i, w in enumerate(widths):
            row.cells[i].width = Cm(w)
            for p in row.cells[i].paragraphs:
                p.paragraph_format.space_after = Pt(2)
    # Repeat the header row on each page.
    tr_pr = t.rows[0]._tr.get_or_add_trPr()
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    tr_pr.append(header)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def block(doc, b):
    kind = b["kind"]
    if kind == "p":
        inline(doc.add_paragraph(), b["text"])
    elif kind == "list":
        for item in b["items"]:
            inline(doc.add_paragraph(style="List Bullet"), item)
    elif kind == "code":
        code(doc, b["title"], b["code"])
    elif kind == "codeTabs":
        for c in b["items"]:
            code(doc, c["title"], c["code"])
    elif kind == "cards":
        table(doc, ["Goal", "How"], [[f"**{i['title']}**", i["text"]] for i in b["items"]], [5.0, 11.0])
    elif kind == "steps":
        for n, step in enumerate(b["items"], 1):
            inline(doc.add_paragraph(), f"**{n}. {step['title']}.** {step['text']}")
            if step.get("code"):
                code(doc, step["code"]["title"], step["code"]["code"])
    elif kind == "table":
        widths = [5.0, 11.0] if len(b["head"]) == 2 else [16.0 / len(b["head"])] * len(b["head"])
        table(doc, b["head"], b["rows"], widths)
    elif kind == "note":
        p = doc.add_paragraph()
        inline(p, f"**{b['title']}.** {b['text']}")
        shade(p._p, "EEF2FF")
        p.paragraph_format.left_indent = Cm(0.2)


FIELD_HEAD = ["Field", "In", "Type", "Required", "About"]
FIELD_WIDTHS = [3.3, 1.5, 4.2, 1.7, 5.3]


def fields(doc, items):
    table(doc, FIELD_HEAD, [[f"`{f['name']}`", f["where"], f["type"], "Yes" if f["required"] else "No", f["description"] or "-"] for f in items], FIELD_WIDTHS)


def main(source, target):
    data = json.load(open(source, encoding="utf8"))
    doc = Document()
    styles(doc)
    for section in doc.sections:
        section.left_margin = section.right_margin = Cm(2.2)
        section.top_margin = section.bottom_margin = Cm(2.2)

    doc.add_paragraph("API, webhooks and SDKs", style="Title")
    sub = doc.add_paragraph()
    inline(sub, "What you can do with them, and how. The guide for developers connecting their software to AI employees.")
    meta = doc.add_paragraph()
    run = meta.add_run(f"Generated {date.today().isoformat()} from the API's contract. The same content is online at /docs. Examples use https://api.example.com: use your API address.")
    run.font.size = Pt(9)
    run.font.color.rgb = MUTED

    doc.add_paragraph("Contents", style="Heading 2")
    for s in data["guide"]:
        doc.add_paragraph(s["title"], style="List Number")
    doc.add_paragraph("API reference", style="List Number")
    doc.add_paragraph("Webhook events", style="List Number")

    for s in data["guide"]:
        if s["id"] == "overview":
            doc.add_page_break()
        doc.add_paragraph(s["title"], style="Heading 1")
        lead = doc.add_paragraph()
        inline(lead, s.get("lead") or "")
        for run in lead.runs:
            run.font.color.rgb = MUTED
        for b in s["blocks"]:
            block(doc, b)

    ref = data["reference"]
    doc.add_page_break()
    doc.add_paragraph("API reference", style="Heading 1")
    inline(doc.add_paragraph(), "Every endpoint, with the permission (scope) its API key needs and the fields it takes. Paths are relative to the API address.")
    for group in ref["groups"]:
        doc.add_paragraph(group["tag"], style="Heading 2")
        for op in group["operations"]:
            doc.add_paragraph(f"{op['method']} {op['path']}", style="Heading 3")
            inline(doc.add_paragraph(), op["summary"])
            notes = [f"Permission: `{op['scope']}`", f"answers {op['status']}" + (" as server-sent events" if op["stream"] else "")]
            if op["idempotent"]:
                notes.append("accepts `Idempotency-Key`")
            p = doc.add_paragraph()
            inline(p, ", ".join(notes) + ".", 9.5)
            if op["fields"]:
                fields(doc, op["fields"])

    doc.add_page_break()
    doc.add_paragraph("Webhook events", style="Heading 1")
    inline(doc.add_paragraph(), "Each is sent as `{ id, type, createdAt, workspaceId, data }`. The tables list the fields of `data`.")
    for e in ref["events"]:
        doc.add_paragraph(e["type"], style="Heading 3")
        inline(doc.add_paragraph(), e["label"])
        if e["fields"]:
            fields(doc, e["fields"])

    doc.save(target)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
