# Stackclever POS

Simple point-of-sale for small stores. Runs as a Windows `.exe` (fully offline) or in a browser (online, also works offline after the first visit).

## Features
- Opening cash and automatic closing balance (expected cash, then over or short after counting)
- Unlimited items; stock goes down automatically on each sale (barcode scanner supported)
- Discount (₱ or %) before you finish the sale
- Receipt you can print or save as PDF
- Cash-out entries, void a sale (stock comes back), sales history, backup and restore
- Data is stored on the device: `%APPDATA%\Stackclever POS\pos-data.json` in the `.exe`, browser storage in the web version

## Folders
- `app/`: the POS itself (HTML/CSS/JS), used by both the web and desktop versions
- `main.js`, `preload.js`: the desktop shell (Electron)
- `dist/`: built `.exe` files (not committed)

## Commands
```
npm install
npm start        # run the desktop app
npm run dist     # build dist/Stackclever-POS-Setup-x.y.z.exe and dist/Stackclever-POS-Portable-x.y.z.exe
```

Web version: host the `app/` folder on any HTTPS site (for example GitHub Pages).
