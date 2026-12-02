# Third-party notices

FasTex bundles or links the following third-party components. The full
license texts are in this directory.

## texlab 5.26.0

- Project: <https://github.com/latex-lsp/texlab>
- License: GNU General Public License, version 3 (see `GPL-3.0.txt`)
- Windows binary: `texlab-x86_64-windows.zip` from
  <https://github.com/latex-lsp/texlab/releases/tag/v5.26.0>
- SHA256 of that release archive:
  `cb028d44c3d2b85d36a2ed52d41a0ff43a341b1f04c500c56c4524c4eb72b316`
- Source code for the exact release:
  <https://github.com/latex-lsp/texlab/tree/v5.26.0>

texlab is distributed as a separate executable and is started as a language
server over standard input/output. It is not modified by FasTex. The
corresponding source of the bundled binary is available at the tag above; if
you need a copy together with the installer, contact the distributor or use
that URL.

## @codemirror/lsp-client 6.3.1

- Project: <https://github.com/codemirror/lsp-client>
- License: MIT (see `MIT-lsp-client.txt`)
- Copyright (C) 2025 Marijn Haverbeke

## MathLive 0.111.1

- Project: <https://github.com/arnog/mathlive>
- License: MIT (see `MIT-mathlive.txt`)
- Copyright (c) 2017 - present Arno Gourdol
- Bundled as `web/vendor/mathlive/` (the minified ESM bundle, its KaTeX
  fonts, keypress sounds and license) from the npm package `mathlive`.

MathLive provides the formula editor tab. It is not modified by FasTex.

## Font Awesome 3.2.1 (icon webfont)

- Project: <https://fontawesome.com/>
- License: SIL Open Font License 1.1 (the font), MIT (the CSS class names)
- Bundled as `latex_tables/assets/fonts/fontawesome-webfont.woff`, used by the
  LaTeX table designer's toolbar and menus.

## PhiTeX / PhiTeX-frontends

The FasTex web build contains the PhiTeX engine and frontend, licensed under
AGPL-3.0-only. See the repository `LICENSE` and the upstream projects:

- <https://github.com/accl-kaust/PhiTeX>
- <https://github.com/accl-kaust/PhiTeX-frontends>
