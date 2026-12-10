# Fonts shipped with the app

All three families are licensed under the SIL Open Font License, Version 1.1,
which permits bundling and redistribution with the application.

| File pattern | Family | Upstream |
|---|---|---|
| `inter-latin-{400,500,600,700}-normal.woff2` | Inter | https://github.com/rsms/inter |
| `cairo-arabic-{400,600,700}-normal.woff2`, `cairo-latin-400-normal.woff2` | Cairo | https://github.com/googlefonts/cairo |
| `jetbrains-mono-latin-400-normal.woff2` | JetBrains Mono | https://github.com/JetBrains/JetBrainsMono |

The files are the woff2 subsets published by Fontsource
(https://fontsource.org), downloaded once and committed here so the app never
requests a font from another origin. The Content-Security-Policy allows fonts
from this origin only (`font-src 'self' data:`).

OFL 1.1 full text: https://openfontlicense.org/open-font-license-official-text/
