# Cari website

A plain HTML and CSS download page. No ads, trackers, cookies or outside files.
Everything a host needs to serve is in `public/`; there is no build step.

## Turn on the download

Set `url` in `public/config.js` to the installer's public `https://….exe` address,
and update `version` and `size` with each release. While `url` is empty or not a
valid address, the page says the download isn't ready and shows no button.

## Run and check

```sh
npm ci
npm run dev            # http://127.0.0.1:4173
npx playwright install chromium
npm test
npm run format:check
```

The screenshot is Cari 0.1.0 on Windows, showing Cari's own artwork. The font is
Manrope, under the SIL Open Font License in `public/licenses/`.
