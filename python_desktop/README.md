# CrediCell — Sistema de Crediário para Loja de Celulares (Desktop Python)

Aplicação desktop offline construída com **Python**, **CustomTkinter**, **SQLite**, **Matplotlib**, **ReportLab** e **OpenPyXL**.

## Estrutura do Projeto

- `main.py` — Ponto de entrada principal da aplicação.
- `app/database.py` — Banco SQLite local permanente (`data/crediario_desktop.db`), backup, hash de senha administrativa e registro de auditoria.
- `app/finance.py` — Cálculos de juros simples, juros compostos, valor financiado, parcelas, lucro estimado e datas mensais.
- `app/validators.py` — Validação de CPF (dígitos verificadores), formatação monetária BRL e status das parcelas.
- `app/reports.py` — Geração de relatórios em PDF (ReportLab), Excel (OpenPyXL) e recibos de pagamento em PDF.
- `app/ui.py` — Interface gráfica completa em CustomTkinter com menu lateral, Dashboard com Matplotlib, Catálogo, Simulador, Clientes (com Ficha Individual), Controle de Parcelas e Relatórios.
- `tests/test_finance.py` — Testes unitários automatizados para cálculos financeiros e validação de CPF.

## Instalação das Dependências

### Linux / macOS
```bash
cd python_desktop
bash install.sh
```

### Windows
Execute `install.bat` ou rode no terminal:
```bat
cd python_desktop
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

## Execução

```bash
python3 main.py
```

No primeiro acesso, o sistema solicitará a criação da senha administrativa da loja. O banco de dados SQLite é criado automaticamente na pasta `data/`.

## Testes Automatizados

```bash
python3 -m unittest discover -s tests -v
```
