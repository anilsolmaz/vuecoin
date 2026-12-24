# VueCoin — Ecosystem Rules

- **Mandatory GitHub Push:** Every backend, frontend, or security change must be committed and pushed to GitHub (`https://github.com/anilsolmaz/vuecoin`) — never leave unpushed live edits on `aws-anil`.
- **Demo & Showcase Sync Check:** After any meaningful UI, `coinBox` layout, portfolio, or settings change, check `C:\projects\anilsolmaz.com\demos\vuecoin\index.html` and `C:\projects\anilsolmaz.com\project-detail.js` (`vuecoin` entry). Update and deploy to `aws-anil:/var/www/anilsolmaz.com/` if worth reflecting.
- **Read-Only & Privacy Rule:** Keep the static demo 100% synthetic (`EX-A..EX-D`, no real API keys/balances/WebSockets) and strictly read-only (`data-demo-disabled` on all stepper/currency/sync/save buttons).
