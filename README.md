# DeptPulse

部門健檢儀表板 — Department health dashboard for a department head managing several PMs:
project RAG (紅黃綠燈) status, key challenges, upcoming milestones and team workload,
on one screen optimized for **1920×1080**.

> Status: **in development**. See the full specification in [docs/SPEC.md](docs/SPEC.md).

## Planned at a glance

- PMs fill in a downloadable Excel/CSV template; the dashboard imports one or more files and merges them by PM.
- All parsing happens in the browser. **No data is uploaded to any server.** The last import is cached in `localStorage` and can be cleared with one click.
- Static site, deployable to GitHub Pages.
- All sample data in this repository is fictional.

## License

MIT (to be added with the first implementation PR).
