from app.database import DatabaseManager
from app.ui import CrediCellApp


def main() -> None:
    db = DatabaseManager()
    app = CrediCellApp(db)
    app.mainloop()


if __name__ == "__main__":
    main()
