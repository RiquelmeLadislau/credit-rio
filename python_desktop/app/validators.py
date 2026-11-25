import re
from datetime import date


def clean_digits(value: str) -> str:
    return re.sub(r"\D", "", value or "")


def clean_cpf(cpf: str) -> str:
    return clean_digits(cpf)[:11]


def format_cpf(cpf: str) -> str:
    d = clean_cpf(cpf)
    if len(d) != 11:
        return d
    return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:11]}"


def is_valid_cpf(cpf: str) -> bool:
    digits = clean_cpf(cpf)
    if len(digits) != 11 or digits == digits[0] * 11:
        return False

    total = sum(int(digits[i]) * (10 - i) for i in range(9))
    rem = (total * 10) % 11
    if rem == 10:
        rem = 0
    if rem != int(digits[9]):
        return False

    total = sum(int(digits[i]) * (11 - i) for i in range(10))
    rem = (total * 10) % 11
    if rem == 10:
        rem = 0
    return rem == int(digits[10])


def format_brl(value: float) -> str:
    formatted = f"{value:,.2f}"
    return "R$ " + formatted.replace(",", "X").replace(".", ",").replace("X", ".")


def effective_installment_status(
    status: str,
    due_date_iso: str,
    paid_amount: float,
    amount: float,
    today_iso: str | None = None,
) -> str:
    if status == "paga" or paid_amount >= amount - 0.005:
        return "paga"
    ref_today = today_iso or date.today().isoformat()
    if due_date_iso[:10] < ref_today:
        return "vencida"
    return "pendente"
