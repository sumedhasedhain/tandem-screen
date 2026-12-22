# Security

Please report a vulnerability through GitHub: open the **Security** tab of this repository and choose
**Report a vulnerability**. Do not open a public issue for it, and do not attach real review data.

Only the latest version gets fixes.

What counts: record text or a file from another reviewer that runs code; any way for the page to send
data out; a way to see the other reviewer's decisions inside the app before the merge; lost or silently
changed decisions.

What is known: decision files and backups are plain JSON, and whoever hosts the page can change its
code. See [docs/production-readiness.md](docs/production-readiness.md).
