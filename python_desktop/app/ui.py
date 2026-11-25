from datetime import date, timedelta
from tkinter import filedialog, messagebox
import customtkinter as ctk
from matplotlib.backends.backend_tkagg import FigureCanvasTkAgg
from matplotlib.figure import Figure

from .database import DatabaseManager
from .finance import calculate_financing
from .reports import export_receipt_pdf, export_table_to_excel, export_table_to_pdf
from .validators import effective_installment_status, format_brl, format_cpf


class CrediCellApp(ctk.CTk):
    def __init__(self, db: DatabaseManager):
        super().__init__()
        self.db = db
        self.title("CrediCell — Sistema de Crediário para Loja de Celulares")
        self.geometry("1280x780")
        ctk.set_appearance_mode("light")
        ctk.set_default_color_theme("green")

        self.container = ctk.CTkFrame(self, fg_color="#F8FAFC")
        self.container.pack(fill="both", expand=True)

        self._show_auth_screen()

    def _clear_container(self) -> None:
        for child in self.container.winfo_children():
            child.destroy()

    def _show_auth_screen(self) -> None:
        self._clear_container()
        configured = self.db.is_admin_configured()

        card = ctk.CTkFrame(self.container, width=420, corner_radius=12, fg_color="#FFFFFF")
        card.place(relx=0.5, rely=0.5, anchor="center")

        title = "Entrar no Sistema" if configured else "Configurar Senha Administrativa"
        ctk.CTkLabel(card, text="CrediCell Celulares", font=("Plus Jakarta Sans", 22, "bold")).pack(
            padx=32, pady=(28, 4)
        )
        ctk.CTkLabel(card, text=title, font=("DM Sans", 14), text_color="#475569").pack(padx=32, pady=(0, 18))

        pw_entry = ctk.CTkEntry(card, placeholder_text="Senha administrativa", show="*", width=320)
        pw_entry.pack(padx=32, pady=6)

        confirm_entry = None
        if not configured:
            confirm_entry = ctk.CTkEntry(card, placeholder_text="Confirmar senha", show="*", width=320)
            confirm_entry.pack(padx=32, pady=6)

        def submit() -> None:
            pw = pw_entry.get().strip()
            if configured:
                if self.db.verify_admin(pw):
                    self._build_main_shell()
                else:
                    messagebox.showerror("Acesso negado", "Senha incorreta.")
            else:
                if pw != (confirm_entry.get().strip() if confirm_entry else ""):
                    messagebox.showerror("Erro", "As senhas não coincidem.")
                    return
                try:
                    self.db.setup_admin(pw)
                    self._build_main_shell()
                except ValueError as err:
                    messagebox.showerror("Erro", str(err))

        ctk.CTkButton(card, text="Acessar" if configured else "Salvar e Iniciar", command=submit, width=320).pack(
            padx=32, pady=(16, 28)
        )

    def _build_main_shell(self) -> None:
        self._clear_container()

        sidebar = ctk.CTkFrame(self.container, width=230, corner_radius=0, fg_color="#0F172A")
        sidebar.pack(side="left", fill="y")
        sidebar.pack_propagate(False)

        ctk.CTkLabel(
            sidebar, text="CrediCell", font=("Plus Jakarta Sans", 20, "bold"), text_color="#FFFFFF"
        ).pack(padx=20, pady=(24, 20), anchor="w")

        self.content = ctk.CTkFrame(self.container, fg_color="#F8FAFC")
        self.content.pack(side="right", fill="both", expand=True)

        sections = [
            ("Dashboard", self.show_dashboard),
            ("Catálogo", self.show_catalog),
            ("Simulador", self.show_simulator),
            ("Clientes", self.show_clients),
            ("Parcelas", self.show_installments),
            ("Relatórios", self.show_reports),
            ("Backup & Auditoria", self.show_security),
        ]

        for label, handler in sections:
            ctk.CTkButton(
                sidebar,
                text=label,
                command=handler,
                fg_color="transparent",
                hover_color="#1E293B",
                anchor="w",
                height=38,
            ).pack(fill="x", padx=12, pady=3)

        self.show_dashboard()

    def _clear_content(self) -> None:
        for w in self.content.winfo_children():
            w.destroy()

    def show_dashboard(self) -> None:
        self._clear_content()
        ctk.CTkLabel(self.content, text="Dashboard Financeiro", font=("Plus Jakarta Sans", 22, "bold")).pack(
            anchor="w", padx=24, pady=(20, 12)
        )

        clients_count = self.db.conn.execute("SELECT COUNT(*) FROM clients").fetchone()[0]
        contracts = self.db.conn.execute("SELECT * FROM contracts").fetchall()
        installments = self.db.conn.execute("SELECT * FROM installments").fetchall()

        total_sold = sum(c["total_client_pays"] for c in contracts)
        total_received = sum(c["down_payment"] for c in contracts) + sum(i["paid_amount"] for i in installments)
        total_receivable = sum(
            max(0.0, i["amount"] - i["paid_amount"]) for i in installments if i["status"] != "paga"
        )
        overdue = sum(
            1
            for i in installments
            if effective_installment_status(i["status"], i["due_date"], i["paid_amount"], i["amount"]) == "vencida"
        )

        grid = ctk.CTkFrame(self.content, fg_color="transparent")
        grid.pack(fill="x", padx=24, pady=6)
        cards = [
            ("Clientes", str(clients_count)),
            ("Aparelhos Vendidos", str(len(contracts))),
            ("Total em Crediário", format_brl(total_sold)),
            ("Total Recebido", format_brl(total_received)),
            ("Total a Receber", format_brl(total_receivable)),
            ("Parcelas Vencidas", str(overdue)),
        ]
        for idx, (lbl, val) in enumerate(cards):
            box = ctk.CTkFrame(grid, fg_color="#FFFFFF", corner_radius=10, border_width=1, border_color="#E2E8F0")
            box.grid(row=idx // 3, column=idx % 3, padx=6, pady=6, sticky="ew")
            grid.columnconfigure(idx % 3, weight=1)
            ctk.CTkLabel(box, text=lbl, text_color="#64748B", font=("DM Sans", 12)).pack(anchor="w", padx=14, pady=(10, 2))
            ctk.CTkLabel(box, text=val, text_color="#0F172A", font=("JetBrains Mono", 18, "bold")).pack(
                anchor="w", padx=14, pady=(0, 12)
            )

        fig = Figure(figsize=(7.5, 3.2), dpi=100)
        ax = fig.add_subplot(111)
        ax.bar(["Vendido", "Recebido", "A Receber"], [total_sold, total_received, total_receivable], color=["#0F172A", "#0D9488", "#D97706"])
        ax.set_title("Resumo Financeiro (R$)")
        canvas = FigureCanvasTkAgg(fig, master=self.content)
        canvas.draw()
        canvas.get_tk_widget().pack(fill="both", expand=True, padx=24, pady=16)

    def show_catalog(self) -> None:
        self._clear_content()
        top = ctk.CTkFrame(self.content, fg_color="transparent")
        top.pack(fill="x", padx=24, pady=(20, 10))
        ctk.CTkLabel(top, text="Catálogo de Aparelhos", font=("Plus Jakarta Sans", 22, "bold")).pack(side="left")

        scroll = ctk.CTkScrollableFrame(self.content, fg_color="#FFFFFF", border_width=1, border_color="#E2E8F0")
        scroll.pack(fill="both", expand=True, padx=24, pady=10)

        devices = self.db.conn.execute("SELECT * FROM devices ORDER BY name").fetchall()
        for dev in devices:
            row = ctk.CTkFrame(scroll, fg_color="#F8FAFC", corner_radius=8)
            row.pack(fill="x", padx=8, pady=5)
            info = f"{dev['name']} · {dev['brand']} · {dev['storage']} · {dev['color']} — {format_brl(dev['cash_price'])} (Estoque: {dev['stock_qty']})"
            ctk.CTkLabel(row, text=info, font=("DM Sans", 13)).pack(side="left", padx=12, pady=10)
            ctk.CTkButton(
                row,
                text="Simular Crediário",
                width=140,
                command=lambda d=dev["id"]: self.show_simulator(d),
            ).pack(side="right", padx=10, pady=6)

    def show_simulator(self, device_id: int | None = None) -> None:
        self._clear_content()
        ctk.CTkLabel(self.content, text="Simulador de Crediário", font=("Plus Jakarta Sans", 22, "bold")).pack(
            anchor="w", padx=24, pady=(20, 10)
        )

        devices = self.db.conn.execute("SELECT * FROM devices WHERE stock_qty > 0 ORDER BY name").fetchall()
        clients = self.db.conn.execute("SELECT * FROM clients ORDER BY full_name").fetchall()
        if not devices or not clients:
            ctk.CTkLabel(self.content, text="Cadastre aparelhos com estoque e clientes para simular.").pack(padx=24, pady=20)
            return

        form = ctk.CTkFrame(self.content, fg_color="#FFFFFF", border_width=1, border_color="#E2E8F0")
        form.pack(fill="x", padx=24, pady=10)

        dev_map = {f"{d['name']} ({format_brl(d['cash_price'])})": d for d in devices}
        cli_map = {f"{c['full_name']} ({format_cpf(c['cpf'])})": c for c in clients}

        default_dev_key = next((k for k, v in dev_map.items() if v["id"] == device_id), list(dev_map.keys())[0])
        dev_var = ctk.StringVar(value=default_dev_key)
        cli_var = ctk.StringVar(value=list(cli_map.keys())[0])
        method_var = ctk.StringVar(value="simple")
        pay_var = ctk.StringVar(value="PIX")

        ctk.CTkOptionMenu(form, values=list(dev_map.keys()), variable=dev_var, width=320).grid(row=0, column=0, padx=12, pady=10)
        ctk.CTkOptionMenu(form, values=list(cli_map.keys()), variable=cli_var, width=320).grid(row=0, column=1, padx=12, pady=10)

        down_entry = ctk.CTkEntry(form, placeholder_text="Entrada (R$)")
        down_entry.insert(0, "300")
        down_entry.grid(row=1, column=0, padx=12, pady=8, sticky="ew")

        parc_entry = ctk.CTkEntry(form, placeholder_text="Parcelas")
        parc_entry.insert(0, "6")
        parc_entry.grid(row=1, column=1, padx=12, pady=8, sticky="ew")

        rate_entry = ctk.CTkEntry(form, placeholder_text="Taxa de juros (%)")
        rate_entry.insert(0, "10")
        rate_entry.grid(row=2, column=0, padx=12, pady=8, sticky="ew")

        due_entry = ctk.CTkEntry(form, placeholder_text="1ª Parcela (AAAA-MM-DD)")
        due_entry.insert(0, (date.today() + timedelta(days=30)).isoformat())
        due_entry.grid(row=2, column=1, padx=12, pady=8, sticky="ew")

        ctk.CTkSegmentedButton(form, values=["simple", "compound"], variable=method_var).grid(row=3, column=0, padx=12, pady=8)
        ctk.CTkOptionMenu(form, values=["PIX", "Dinheiro", "Carnê da Loja", "Boleto Bancário"], variable=pay_var).grid(
            row=3, column=1, padx=12, pady=8
        )

        result_lbl = ctk.CTkLabel(self.content, text="", font=("JetBrains Mono", 13), justify="left")
        result_lbl.pack(anchor="w", padx=24, pady=10)

        def run_sim() -> None:
            dev = dev_map[dev_var.get()]
            try:
                res = calculate_financing(
                    device_price=dev["cash_price"],
                    down_payment=float(down_entry.get()),
                    installments_count=int(parc_entry.get()),
                    interest_rate_percent=float(rate_entry.get()),
                    interest_method=method_var.get(),
                    first_due_date=due_entry.get().strip(),
                    cost_price=dev["cost_price"],
                )
                result_lbl.configure(
                    text=(
                        f"Restante após entrada: {format_brl(res.remaining_after_down_payment)}\n"
                        f"Juros aplicados: {format_brl(res.interest_amount)}\n"
                        f"Total financiado: {format_brl(res.financed_total)}\n"
                        f"Parcela: {res.installments_count}x de {format_brl(res.installment_value)}\n"
                        f"Total final pago pelo cliente: {format_brl(res.total_client_pays)}\n"
                        f"Lucro estimado: {format_brl(res.estimated_profit)}"
                    )
                )
            except Exception as exc:
                messagebox.showerror("Simulação inválida", str(exc))

        def confirm_sale() -> None:
            dev = dev_map[dev_var.get()]
            cli = cli_map[cli_var.get()]
            try:
                code = self.db.create_contract(
                    client_id=cli["id"],
                    device_id=dev["id"],
                    down_payment=float(down_entry.get()),
                    installments_count=int(parc_entry.get()),
                    interest_rate=float(rate_entry.get()),
                    interest_method=method_var.get(),
                    first_due_date=due_entry.get().strip(),
                    payment_method=pay_var.get(),
                )
                messagebox.showinfo("Venda Confirmada", f"Contrato {code} criado com sucesso.")
                self.show_installments()
            except Exception as exc:
                messagebox.showerror("Erro ao confirmar venda", str(exc))

        btns = ctk.CTkFrame(self.content, fg_color="transparent")
        btns.pack(anchor="w", padx=24, pady=6)
        ctk.CTkButton(btns, text="Calcular Simulação", command=run_sim).pack(side="left", padx=(0, 10))
        ctk.CTkButton(btns, text="Confirmar Venda no Crediário", command=confirm_sale, fg_color="#0F172A").pack(side="left")
        run_sim()

    def show_clients(self) -> None:
        self._clear_content()
        ctk.CTkLabel(self.content, text="Clientes Cadastrados", font=("Plus Jakarta Sans", 22, "bold")).pack(
            anchor="w", padx=24, pady=(20, 10)
        )
        scroll = ctk.CTkScrollableFrame(self.content, fg_color="#FFFFFF", border_width=1, border_color="#E2E8F0")
        scroll.pack(fill="both", expand=True, padx=24, pady=10)
        clients = self.db.conn.execute("SELECT * FROM clients ORDER BY full_name").fetchall()
        for c in clients:
            ctk.CTkLabel(
                scroll,
                text=f"{c['full_name']} · CPF {format_cpf(c['cpf'])} · Tel. {c['phone']} · Cadastro {c['created_at'][:10]}",
                font=("DM Sans", 13),
            ).pack(anchor="w", padx=12, pady=6)

    def show_installments(self) -> None:
        self._clear_content()
        ctk.CTkLabel(self.content, text="Controle de Parcelas", font=("Plus Jakarta Sans", 22, "bold")).pack(
            anchor="w", padx=24, pady=(20, 10)
        )
        scroll = ctk.CTkScrollableFrame(self.content, fg_color="#FFFFFF", border_width=1, border_color="#E2E8F0")
        scroll.pack(fill="both", expand=True, padx=24, pady=10)
        rows = self.db.conn.execute(
            """
            SELECT i.*, ct.contract_code, c.full_name
            FROM installments i
            JOIN contracts ct ON ct.id = i.contract_id
            JOIN clients c ON c.id = ct.client_id
            ORDER BY i.due_date ASC
            """
        ).fetchall()

        for r in rows:
            eff = effective_installment_status(r["status"], r["due_date"], r["paid_amount"], r["amount"])
            frame = ctk.CTkFrame(scroll, fg_color="#F8FAFC")
            frame.pack(fill="x", padx=8, pady=4)
            txt = f"{r['contract_code']} · #{r['installment_number']} · {r['full_name']} · Venc. {r['due_date']} · {format_brl(r['amount'])} · {eff.upper()}"
            ctk.CTkLabel(frame, text=txt, font=("DM Sans", 12)).pack(side="left", padx=10, pady=8)

            def pay_inst(inst_row=r) -> None:
                if inst_row["status"] == "paga":
                    if not messagebox.askyesno("Confirmar", "Parcela já paga. Registrar novo lançamento mesmo assim?"):
                        return
                    receipt = self.db.register_installment_payment(
                        inst_row["id"], inst_row["amount"], "PIX", force_repay=True
                    )
                else:
                    rem = max(0.0, inst_row["amount"] - inst_row["paid_amount"])
                    receipt = self.db.register_installment_payment(inst_row["id"], rem, "PIX")
                path = filedialog.asksaveasfilename(defaultextension=".pdf", initialfile=f"recibo-{receipt}.pdf")
                if path:
                    export_receipt_pdf(
                        path,
                        "CrediCell Celulares",
                        receipt,
                        inst_row["full_name"],
                        inst_row["contract_code"],
                        f"Parcela #{inst_row['installment_number']}",
                        inst_row["amount"],
                        "PIX",
                        date.today().isoformat(),
                    )
                self.show_installments()

            ctk.CTkButton(frame, text="Registrar Pagamento", width=150, command=pay_inst).pack(side="right", padx=10, pady=5)

    def show_reports(self) -> None:
        self._clear_content()
        ctk.CTkLabel(self.content, text="Relatórios (PDF e Excel)", font=("Plus Jakarta Sans", 22, "bold")).pack(
            anchor="w", padx=24, pady=(20, 10)
        )

        def export_sales(fmt: str) -> None:
            contracts = self.db.conn.execute(
                """
                SELECT ct.contract_code, c.full_name, ct.device_snapshot_name, ct.total_client_pays, ct.estimated_profit
                FROM contracts ct JOIN clients c ON c.id = ct.client_id
                """
            ).fetchall()
            headers = ["Contrato", "Cliente", "Aparelho", "Total Final", "Lucro Estimado"]
            rows = [
                [r["contract_code"], r["full_name"], r["device_snapshot_name"], format_brl(r["total_client_pays"]), format_brl(r["estimated_profit"])]
                for r in contracts
            ]
            ext = ".pdf" if fmt == "pdf" else ".xlsx"
            path = filedialog.asksaveasfilename(defaultextension=ext, initialfile=f"relatorio-vendas{ext}")
            if not path:
                return
            if fmt == "pdf":
                export_table_to_pdf(path, "Relatório de Vendas Realizadas", "CrediCell Celulares", headers, rows)
            else:
                export_table_to_excel(path, "Relatório de Vendas Realizadas", headers, rows)
            messagebox.showinfo("Exportação Concluída", f"Arquivo salvo em: {path}")

        bar = ctk.CTkFrame(self.content, fg_color="transparent")
        bar.pack(anchor="w", padx=24, pady=12)
        ctk.CTkButton(bar, text="Exportar Vendas em PDF", command=lambda: export_sales("pdf")).pack(side="left", padx=(0, 12))
        ctk.CTkButton(bar, text="Exportar Vendas em Excel", command=lambda: export_sales("xlsx"), fg_color="#0F172A").pack(side="left")

    def show_security(self) -> None:
        self._clear_content()
        ctk.CTkLabel(self.content, text="Backup e Auditoria", font=("Plus Jakarta Sans", 22, "bold")).pack(
            anchor="w", padx=24, pady=(20, 10)
        )

        def do_backup() -> None:
            path = self.db.create_backup()
            messagebox.showinfo("Backup Gerado", f"Backup salvo em:\n{path}")
            self.show_security()

        ctk.CTkButton(self.content, text="Gerar Backup SQLite Agora", command=do_backup).pack(anchor="w", padx=24, pady=10)
        box = ctk.CTkScrollableFrame(self.content, fg_color="#FFFFFF", border_width=1, border_color="#E2E8F0")
        box.pack(fill="both", expand=True, padx=24, pady=10)
        for log in self.db.conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 50").fetchall():
            ctk.CTkLabel(box, text=f"[{log['created_at'][:16]}] {log['action']}: {log['details']}", font=("DM Sans", 12)).pack(
                anchor="w", padx=10, pady=3
            )
