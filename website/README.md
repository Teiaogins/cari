# Cari website

A download page in HTML, CSS and a little JavaScript. No ads, trackers, cookies or outside files.
Everything a host needs to serve is in `public/`; there is no build step.

## Release a new version

1. In `public/config.js`, set `url` to the installer's public `https://….exe`
   address, and update `version` and `size`.
2. Run `npm run check:download`. It fetches the installer and checks it is a
   Windows program of the size you wrote.

While `url` is empty or not a valid address, the page says the download isn't
ready and shows no button.

## Change the app picture

Replace `public/img/cari-app.webp` with a full-window picture of any size. If it
shows something else, update its `alt` text in `public/index.html`.

## Run and check

```sh
npm ci
npm run dev            # http://127.0.0.1:4173
npx playwright install chromium
npm test
npm run format:check
```

The logo is `public/img/logo.svg`. The top of `index.html` holds the same shapes
inline so each piece can move; change both together. Movement lives in
`public/motion.js` and the end of `public/style.css`. It stops for visitors who
ask their system for less motion, and the page has its own pause button.

The app picture is Cari 0.1.0 on Windows, showing Cari's own artwork. The font is
Manrope, under the SIL Open Font License in `public/licenses/`.
