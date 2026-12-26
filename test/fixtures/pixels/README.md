# Pixel-diff fixtures (PANT-3584)

Small lossless WebP screenshots for `test/diff-pixels.test.ts`, drawn with Python PIL and saved with
`Image.save(path, 'WEBP', lossless=True)`.

| File | Size | Content |
|---|---|---|
| `base.webp` | 320x200 | Dark header, a magenta (`#FF00FF`, the capture mask colour) avatar block, grey text bars, a blue button at (40,120)-(140,150) and a grey control. |
| `same.webp` | 320x200 | Pixel-identical to `base.webp`. |
| `button-changed.webp` | 320x200 | `base.webp` with the button red: 101x31 = 3131 changed pixels, 4.892%. |
| `taller.webp` | 320x260 | `base.webp` on a taller canvas (a full-page shot that grew). |
| `wider.webp` | 400x200 | The same layout drawn 400 px wide, with the avatar block kept near the right edge (a different viewport width). |
