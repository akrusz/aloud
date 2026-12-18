# Third-party notices

aloud itself is licensed under the AGPL-3.0 ([LICENSE](LICENSE), with an
[App Store distribution exception](LICENSE-EXCEPTION.md)). The shipped web,
desktop, and mobile builds also contain third-party components, listed here with
their licenses.

## Vendored assets (committed to this repo, shipped in every build)

### Silero VAD - `ts/ui/src/assets/silero_vad_op18_ifless.onnx`

The speech-probability model behind on-device voice activity detection
(`ts/ui/src/adapters/silero-vad.ts`).

| | |
|---|---|
| Project | [silero-vad](https://github.com/snakers4/silero-vad) |
| Version | v6.2.1 (`silero_vad_op18_ifless.onnx`) |
| License | MIT |
| Copyright | Copyright (c) 2020-present Silero Team |

> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
> of the Software, and to permit persons to whom the Software is furnished to do
> so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

Why this particular export, and how to upgrade it, is in
[`ts/ui/src/assets/README.md`](ts/ui/src/assets/README.md).

### Knewave - `assets/fonts/knewave-v15.woff2`

The typeface of the older "aloud." wordmark, still in the promo films and the
store graphics (`assets/promo`, `assets/store`). The license travels beside it as `knewave-OFL.txt`.

| | |
|---|---|
| Project | [Knewave](https://fonts.google.com/specimen/Knewave), by Tyler Finck |
| Version | 1.001 (the file Google Fonts serves as v15) |
| License | SIL Open Font License 1.1 |

> Copyright (c) 2010, Tyler Finck <hello@sursly.com>, with Reserved Font Name: "Knewave".
>
> This Font Software is licensed under the SIL Open Font License, Version 1.1.
> This license is copied below, and is also available with a FAQ at:
> http://scripts.sil.org/OFL
>
> Version 1.1 - 26 February 2007
>
>
> SIL Open Font License
> ====================================================
>
>
> Preamble
> ----------
>
> The goals of the Open Font License (OFL) are to stimulate worldwide
> development of collaborative font projects, to support the font creation
> efforts of academic and linguistic communities, and to provide a free and
> open framework in which fonts may be shared and improved in partnership
> with others.
>
> The OFL allows the licensed fonts to be used, studied, modified and
> redistributed freely as long as they are not sold by themselves. The
> fonts, including any derivative works, can be bundled, embedded,
> redistributed and/or sold with any software provided that any reserved
> names are not used by derivative works. The fonts and derivatives,
> however, cannot be released under any other type of license. The
> requirement for fonts to remain under this license does not apply
> to any document created using the fonts or their derivatives.
>
> Definitions
> -------------
>
> `"Font Software"` refers to the set of files released by the Copyright
> Holder(s) under this license and clearly marked as such. This may
> include source files, build scripts and documentation.
>
> `"Reserved Font Name"` refers to any names specified as such after the
> copyright statement(s).
>
> `"Original Version"` refers to the collection of Font Software components as
> distributed by the Copyright Holder(s).
>
> `"Modified Version"` refers to any derivative made by adding to, deleting,
> or substituting -- in part or in whole -- any of the components of the
> Original Version, by changing formats or by porting the Font Software to a
> new environment.
>
> `"Author"` refers to any designer, engineer, programmer, technical
> writer or other person who contributed to the Font Software.
>
> Permission & Conditions
> ------------------------
>
> Permission is hereby granted, free of charge, to any person obtaining
> a copy of the Font Software, to use, study, copy, merge, embed, modify,
> redistribute, and sell modified and unmodified copies of the Font
> Software, subject to the following conditions:
>
> 1. Neither the Font Software nor any of its individual components,
> in Original or Modified Versions, may be sold by itself.
>
> 2. Original or Modified Versions of the Font Software may be bundled,
> redistributed and/or sold with any software, provided that each copy
> contains the above copyright notice and this license. These can be
> included either as stand-alone text files, human-readable headers or
> in the appropriate machine-readable metadata fields within text or
> binary files as long as those fields can be easily viewed by the user.
>
> 3. No Modified Version of the Font Software may use the Reserved Font
> Name(s) unless explicit written permission is granted by the corresponding
> Copyright Holder. This restriction only applies to the primary font name as
> presented to the users.
>
> 4. The name(s) of the Copyright Holder(s) or the Author(s) of the Font
> Software shall not be used to promote, endorse or advertise any
> Modified Version, except to acknowledge the contribution(s) of the
> Copyright Holder(s) and the Author(s) or with their explicit written
> permission.
>
> 5. The Font Software, modified or unmodified, in part or in whole,
> must be distributed entirely under this license, and must not be
> distributed under any other license. The requirement for fonts to
> remain under this license does not apply to any document created
> using the Font Software.
>
> Termination
> -----------
>
> This license becomes null and void if any of the above conditions are
> not met.
>
>
> DISCLAIMER
>
> THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
> EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
> MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
> OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
> COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
> INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
> DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
> FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
> OTHER DEALINGS IN THE FONT SOFTWARE.

### Fredoka - `ts/ui/src/assets/fredoka.woff2`, copied to `docs/assets/fonts/fredoka.woff2`

The typeface of headings, names and buttons in the app and on the site, its
latin subset only. The license travels beside each copy as `fredoka-OFL.txt`.

| | |
|---|---|
| Project | [Fredoka](https://github.com/hafontia/Fredoka-One), by The Fredoka Project Authors |
| License | SIL Open Font License 1.1 (the text under Knewave, above) |

> Copyright 2016 The Fredoka Project Authors (https://github.com/hafontia/Fredoka-One)
>
> This Font Software is licensed under the SIL Open Font License, Version 1.1.

### Lucide "flame" icon - `FLAME_PATH` in `ts/ui/src/embers.ts`

The outline of each flame in the session's ember level control, inlined as one
SVG path.

| | |
|---|---|
| Project | [Lucide](https://github.com/lucide-icons/lucide) |
| Icon | `flame` (not one of the Feather-derived icons, so ISC alone) |
| License | ISC |
| Copyright | Copyright (c) 2026 Lucide Icons and Contributors |

> Permission to use, copy, modify, and/or distribute this software for any
> purpose with or without fee is hereby granted, provided that the above
> copyright notice and this permission notice appear in all copies.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
> WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
> MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
> ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
> WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
> ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
> OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

## Dependencies

npm and Cargo packages are declared, not vendored - they arrive at build time and
each carries its own license. The authoritative lists are `ts/package.json`,
`ts/ui/package.json`, `ts/server/package.json`, and
`ts/src-tauri/Cargo.toml`; resolved trees with licenses come from
`npm ls --all` / `cargo tree` (or `npx license-checker`).

Notable runtime components in the client bundle:

| Component | License | Role |
|---|---|---|
| [onnxruntime-web](https://github.com/microsoft/onnxruntime) | MIT | Runs the Silero model in WASM |

## Keeping this current

Adding a **vendored** binary or source file from another project means a section
here, not just a note in a directory README. So does artwork copied into our
own source, like an inlined icon path. Declared dependencies do not - the
manifests cover those.
