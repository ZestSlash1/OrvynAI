# Dashboard asset notices

- Inter and JetBrains Mono are bundled locally under the SIL Open Font License
  1.1. Copyright notices and the license are in `public/fonts/OFL.txt`.
- The 12 current JPEG wallpapers in `src/assets/wallpapers/` are AI-generated
  replacements created for ODS on 2026-09-24 under maintainer authorization.
  They use generic text prompts, with no former wallpaper supplied as an input,
  and are distributed under the repository's Apache-2.0 license to the extent
  applicable rights exist. They are not device-vendor wallpapers or location
  photographs. The [provenance ledger](../../../docs/ASSET-PROVENANCE.md)
  records concepts, dimensions and master/distribution hashes. Older images
  remain in history and older releases; this notice grants no rights in them.
- The OrvynAI mark and wordmark (`public/orvyn-mark.svg`, `public/orvyn-favicon.svg`,
  `public/orvyn-icon-*.png`, `public/orvyn-apple-touch-icon.png`, `public/orvyn.ico`
  and `src/assets/orvyn-mark.svg`) were drawn for OrvynAI on 2026-12-31: a lime
  rounded square with a dark ring. They are distributed under the repository's
  Apache-2.0 license. The earlier ODS and Osmantic marks and the ODS wordmark
  were removed from the dashboard; they remain in Git history with the status
  recorded there, and this notice grants no rights in them.
- Pixel's mascot renderer and workbench adaptation come from the Osmantic Pixel
  project. Read the current [Pixel License for ODS](../../../vendor/pixel/LICENSE.md)
  and [third-party notices](../../../vendor/pixel/THIRD_PARTY_NOTICES.md).
  Retain those notices with Pixel-derived material. The older notices in
  `../../../docs/pixel/upstream/` are a historical snapshot, not the current
  distribution grant. This contribution does not relicense upstream material.
- Third-party JavaScript packages retain their own licenses. Dependency versions
  and integrity hashes are recorded in `package-lock.json`.

No external image or font service is contacted to render the themes or profile.
Profile photos are cropped/resized in the browser and saved in that browser's
local storage; they are not uploaded to the model or a remote image service.
