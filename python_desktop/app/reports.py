from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet

from .validators import format_brl


def export_table_to_pdf(
    output_path: str | Path,
    title: str,
    subtitle: str,
    headers: list[str],
    rows: list[list[str]],
) -> Path:
    path = Path(output_path)
    doc = SimpleDocTemplate(str(path), pagesize=landscape(A4), leftMargin=28, rightMargin=28, topMargin=28, bottomMargin=28)
    styles = getSampleStyleSheet()
    elements = [
        Paragraph(f"<b>{title}</b>", styles["Title"]),
        Paragraph(subtitle, styles["Normal"]),
        Spacer(1, 12),
    ]
    data = [headers] + (rows if rows else [["Sem registros" if i == 0 else "" for i in range(len(headers))]])
    table = Table(data, repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F172A")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                ("PADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    elements.append(table)
    doc.build(elements)
    return path


def export_table_to_excel(
    output_path: str | Path,
    title: str,
    headers: list[str],
    rows: list[list[str | float | int]],
) -> Path:
    path = Path(output_path)
    wb = Workbook()
    ws = wb.active
    ws.title = "Relatorio"
    ws.append([title])
    ws["A1"].font = Font(bold=True, size=14)
    ws.append([])
    ws.append(headers)
    header_row = ws[3]
    for cell in header_row:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="0F172A")

    for r in rows:
        ws.append(list(r))

    for col in ws.columns:
        max_len = max((len(str(c.value or "")) for c in col), default=12)
        ws.column_dimensions[col[0].column_letter].width = min(max_len + 4, 40)

    wb.save(path)
    return path


def export_receipt_pdf(
    output_path: str | Path,
    store_name: str,
    receipt_code: str,
    client_name: str,
    contract_code: str,
    installment_label: str,
    amount_paid: float,
    payment_method: str,
    paid_at: str,
) -> Path:
    return export_table_to_pdf(
        output_path=output_path,
        title=f"{store_name} — Recibo {receipt_code}",
        subtitle=f"Pagamento registrado em {paid_at[:10]}",
        headers=["Campo", "Informação"],
        rows=[
            ["Cliente", client_name],
            ["Contrato", contract_code],
            ["Parcela", installment_label],
            ["Valor Pago", format_brl(amount_paid)],
            ["Forma de Pagamento", payment_method],
            ["Código do Recibo", receipt_code],
        ],
    )
