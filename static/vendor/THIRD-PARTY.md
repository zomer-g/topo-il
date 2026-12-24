# Third-party code in this folder

These files are copied, minified, from their projects and keep those projects' licences.

- `maplibre-gl.js`, `maplibre-gl.css`: MapLibre GL JS, BSD-3-Clause, see `maplibre-LICENSE.txt` and https://github.com/maplibre/maplibre-gl-js
- `maplibre-contour.js`: maplibre-contour, BSD-3-Clause, see `maplibre-contour-LICENSE.txt` and https://github.com/onthegomap/maplibre-contour
- `mapbox-gl-rtl-text.js`: mapbox-gl-rtl-text, BSD-2-Clause with the ICU (Unicode) licence of the code it derives from, see `mapbox-gl-rtl-text-LICENSE.txt` and https://github.com/mapbox/mapbox-gl-rtl-text
- `pdfjs/`: PDF.js 6.5.438 (legacy build), Apache-2.0, see `pdfjs/LICENSE.txt` and https://github.com/mozilla/pdf.js. Its image decoders: OpenJPEG (BSD-2-Clause), JBIG2 from PDFium (BSD-3-Clause / Apache-2.0) and qcms (MIT), see the `pdfjs/LICENSE_*` files. Used only on the admin page `/admin/models`. Its fonts and script sandbox are left out on purpose.

The Rubik fonts in `static/fonts/` (`rubik-hebrew.woff2`, `rubik-latin.woff2`) are under the SIL Open Font License 1.1, see `static/fonts/OFL.txt` and https://github.com/googlefonts/rubik
