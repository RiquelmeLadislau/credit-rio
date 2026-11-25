import calendar
from dataclasses import dataclass
from datetime import date


def round2(value: float) -> float:
    return round(float(value) + 1e-12, 2)


@dataclass
class SimulatedInstallment:
    installment_number: int
    due_date: str
    amount: float


@dataclass
class FinancingResult:
    device_price: float
    cost_price: float
    down_payment: float
    remaining_after_down_payment: float
    interest_rate_percent: float
    interest_method: str  # "simple" | "compound"
    rate_mode: str        # "monthly" | "total"
    installments_count: int
    interest_amount: float
    financed_total: float
    installment_value: float
    total_client_pays: float
    estimated_profit: float
    schedule: list[SimulatedInstallment]


def generate_installment_dates(first_due_date: str, count: int) -> list[str]:
    if count < 1 or count > 60:
        raise ValueError("A quantidade de parcelas deve ser entre 1 e 60.")
    try:
        start = date.fromisoformat(first_due_date[:10])
    except ValueError as exc:
        raise ValueError("Data da primeira parcela inválida. Use AAAA-MM-DD.") from exc

    dates: list[str] = []
    for i in range(count):
        total_months = (start.month - 1) + i
        year = start.year + (total_months // 12)
        month = (total_months % 12) + 1
        last_day = calendar.monthrange(year, month)[1]
        day = min(start.day, last_day)
        dates.append(date(year, month, day).isoformat())
    return dates


def calculate_financing(
    device_price: float,
    down_payment: float,
    installments_count: int,
    interest_rate_percent: float,
    interest_method: str = "simple",
    first_due_date: str = "",
    cost_price: float | None = None,
    rate_mode: str = "monthly",
) -> FinancingResult:
    device_price = round2(device_price)
    down_payment = round2(down_payment)
    interest_rate_percent = round2(interest_rate_percent)
    cost = round2(cost_price) if (cost_price is not None and cost_price > 0) else round2(device_price * 0.72)

    if device_price <= 0:
        raise ValueError("O valor do aparelho deve ser maior que zero.")
    if down_payment < 0:
        raise ValueError("O valor da entrada não pode ser negativo.")
    if down_payment >= device_price:
        raise ValueError("A entrada deve ser menor que o valor do aparelho.")
    if not isinstance(installments_count, int) or installments_count < 1 or installments_count > 60:
        raise ValueError("A quantidade de parcelas deve ser entre 1 e 60.")
    if interest_rate_percent < 0 or interest_rate_percent > 100:
        raise ValueError("A taxa de juros deve estar entre 0% e 100%.")
    if interest_method not in ("simple", "compound"):
        raise ValueError("Método de cálculo deve ser 'simple' ou 'compound'.")

    remaining = round2(device_price - down_payment)
    rate = interest_rate_percent / 100.0
    financed_total = remaining

    if rate > 0:
        if rate_mode == "total":
            if interest_method == "simple":
                financed_total = round2(remaining * (1.0 + rate))
            else:
                per_period = (1.0 + rate) ** (1.0 / installments_count) - 1.0
                financed_total = round2(remaining * ((1.0 + per_period) ** installments_count))
        else:
            if interest_method == "simple":
                financed_total = round2(remaining * (1.0 + rate * installments_count))
            else:
                financed_total = round2(remaining * ((1.0 + rate) ** installments_count))

    interest_amount = round2(financed_total - remaining)
    total_client_pays = round2(down_payment + financed_total)
    base_inst = int((financed_total / installments_count) * 100) / 100.0
    remainder_cents = round2(financed_total - (base_inst * installments_count))

    ref_date = first_due_date or date.today().isoformat()
    dates = generate_installment_dates(ref_date, installments_count)
    schedule: list[SimulatedInstallment] = []
    for idx, d in enumerate(dates):
        amt = round2(base_inst + remainder_cents) if idx == installments_count - 1 else round2(base_inst)
        schedule.append(SimulatedInstallment(installment_number=idx + 1, due_date=d, amount=amt))

    installment_value = round2(financed_total / installments_count)
    estimated_profit = round2(total_client_pays - cost)

    return FinancingResult(
        device_price=device_price,
        cost_price=cost,
        down_payment=down_payment,
        remaining_after_down_payment=remaining,
        interest_rate_percent=interest_rate_percent,
        interest_method=interest_method,
        rate_mode=rate_mode,
        installments_count=installments_count,
        interest_amount=interest_amount,
        financed_total=financed_total,
        installment_value=installment_value,
        total_client_pays=total_client_pays,
        estimated_profit=estimated_profit,
        schedule=schedule,
    )
