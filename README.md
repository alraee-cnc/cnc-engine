# الراعي ل CNC

A single-page tool for a CNC router: it takes an image or a DXF and gives back an R12 DXF in millimetres, ready for the cutting software, and reports the size, the thin-contour count, the closest pairs and the smallest bit that fits the design. Contours can be selected, edited, moved and deleted in the preview before export.

`index.html` is the build. It is one self-contained file: no external URLs, no analytics, and it works offline once loaded. `manifest.webmanifest`, `sw.js` and the icons are what make it installable as a program and let it pick up a new build by itself.

## Publishing a new build

Replace `index.html` with the new file, commit and push. GitHub Pages redeploys the same URL in about a minute.

```
cp /path/to/new-build.html index.html
git add index.html && git commit -m "new build" && git push
```
