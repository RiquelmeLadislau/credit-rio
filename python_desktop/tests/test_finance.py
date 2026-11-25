import tempfile
import unittest
from pathlib import Path

from app.database import DatabaseManager
from app.finance import calculate_financing, generate_installment_dates
from app.validators import format_cpf, is_valid_cpf


class FinanceCalculationTests(unittest.TestCase):
    def test_simple_interest_monthly_example(self):
        res = calculate_financing(
            device_price=1200.0,
            down_payment=300.0,
            installments_count=6,
            interest_rate_percent=10.0,
            interest_method="simple",
            first_due_date="2026-12-10",
            cost_price=850.0,
            rate_mode="monthly",
        )
        self.assertEqual(res.remaining_after_down_payment, 900.0)
        self.assertEqual(res.interest_amount, 540.0)
        self.assertEqual(res.financed_total, 1440.0)
        self.assertEqual(res.installment_value, 240.0)
        self.assertEqual(res.total_client_pays, 1740.0)
        self.assertEqual(res.estimated_profit, 890.0)
        self.assertAlmostEqual(sum(s.amount for s in res.schedule), res.financed_total, places=2)

    def test_compound_interest_monthly(self):
        res = calculate_financing(
            device_price=1200.0,
            down_payment=300.0,
            installments_count=6,
            interest_rate_percent=10.0,
            interest_method="compound",
            first_due_date="2026-12-10",
            cost_price=850.0,
            rate_mode="monthly",
        )
        self.assertEqual(res.financed_total, 1594.4)
        self.assertEqual(res.interest_amount, 694.4)
        self.assertEqual(res.total_client_pays, 1894.4)
        self.assertAlmostEqual(sum(s.amount for s in res.schedule), 1594.4, places=2)

    def test_month_end_dates_and_leap_year(self):
        self.assertEqual(
            generate_installment_dates("2027-01-31", 4),
            ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"],
        )
        self.assertEqual(
            generate_installment_dates("2028-01-31", 2),
            ["2028-01-31", "2028-02-29"],
        )

    def test_cpf_validation_and_duplicate_block(self):
        self.assertTrue(is_valid_cpf("529.982.247-25"))
        self.assertFalse(is_valid_cpf("111.111.111-11"))
        self.assertEqual(format_cpf("52998224725"), "529.982.247-25")

        with tempfile.TemporaryDirectory() as tmp:
            db = DatabaseManager(Path(tmp) / "test.db")
            db.add_client("Cliente Original", "52998224725", "(11) 98432-1190")
            with self.assertRaises(ValueError):
                db.add_client("Duplicado", "52998224725", "(11) 90000-0000")
            db.conn.close()


if __name__ == "__main__":
    unittest.main()
