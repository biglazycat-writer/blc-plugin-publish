# WeChat Publishing (blc-plugin-publish)

[简体中文](README.md) | **English**

A BigLazyCat Writer plugin for formatting Markdown, designing covers, and sending articles to WeChat as drafts or scheduled publications.

Requires BigLazyCat Writer **0.4.18 or newer**. The account must be WeChat-verified, with the egress IP on the allowlist.

## Highlights

- **Official Account themes** include plain text, colored section markers and a monochrome layout, with two levels of body headings.
- **Live preview** sits next to the editor and reflects your edits and changes applied by the built-in AI.
- **Cover workspace** lets you choose an image and frame its landscape and square crops.
- **Publication plan** submits drafts on a local schedule, tracks WeChat's status and lets you cancel pending plans.
- **WeChat material library** manages images, audio and video in a large dialog, with previews, multiple uploads and deletion.
- **Body materials** place images and GIFs from the material library into the article, anchored to paragraph text, without touching the document.
- **PNG chapter icons** support a random mix or one fixed icon, placed behind headings or on either side.

## Usage

1. Install and enable the plugin in the plugin center;
2. Open the account settings, enter AppID / AppSecret and an optional proxy;
3. Run "Check WeChat IP allowlist" and add the reported egress IP to the allowlist in the WeChat console;
4. Right-click in the editor and choose 「公众号预览」 (WeChat preview). The preview opens side by side on the right of the editor: edit the article on the left, check the WeChat layout on the right.
5. Set the cover and summary, then create a draft or schedule publication.

Choose 「黑白留白」 (Monochrome space) in the preview's theme selector for right-aligned section headings and grayscale colors. Its defaults use 16px body text, double line spacing, 1.2em paragraph spacing and 10px of extra padding on each side. Tune these under Body styling.

When you open account settings from the preview, choose 「返回预览」 (Back to preview) to save your changes and return to the same preview.

Open 「素材库」 (Material library) from Publish settings or account settings. Browse images, audio and video by page, select a material to preview it, or upload several files. Video uploads include title and description fields. Failed uploads can be retried without uploading successful files again. Select materials and confirm deletion to remove them from the WeChat account.

Images accept BMP, PNG, JPEG and GIF up to 10 MiB. Audio accepts MP3, WMA, WAV and AMR up to 2 MiB and 60 seconds. Videos accept MP4 up to 10 MiB. Playback depends on the local browser; files can also be downloaded.

To place an image or GIF from the material library inside the article, right-click a paragraph in the preview and choose 「在下方插入微信素材」 (Insert below) or 「在上方插入微信素材」 (Insert above), then open an image in the material library and choose 「插入到正文」 (Insert into article). The material is stored only in this article's publish settings; the document is never changed. When paragraphs are added or removed, the material stays with its original paragraph. If that paragraph is gone, the Body materials card marks it as 「位置失效」 (position lost) and it is left out of the published article. Right-click the material in the preview, or choose Remove in the card, to drop it.

Choose 「色块标题」 (Badge heading) under Section marker to put the number and the title together inside a rounded block in the theme's accent color (`01 · Title`).

Choose 「图标标题」 (Icon heading) under Publish settings → Body styling → Section marker. Upload transparent PNGs and adjust their placement, size, opacity and optional underline. Pick an icon from the library to use for all headings, or shuffle a random mix. Articles share the library and save their own settings; the preview, clipboard and draft keep the same arrangement.

GIFs in the document keep their animation when sent as draft images. They are uploaded to the WeChat material library; reduce files over 10 MiB before creating the draft.

## Development

```bash
npm ci             # install dependencies (SDK locked as a vendor artifact)
npm run typecheck  # strict typecheck for backend and view
npm run build      # tsc for the backend + vite bundle for the view
npm test           # backend integration tests (local mock WeChat server) + UI unit tests
```

- The project is independent of desktop sources: formatting code, themes and tests live in this repository; the command list is the `biglazycat` field in `package.json`;
- The draft and schedule commands create WeChat drafts. The host invokes `publication.tick` to submit due drafts.
- Releases: bump the version, add a CHANGELOG section, push a `v*` tag — GitHub Actions builds, tests and publishes the Release (`.tgz` plus SHA-256).

Architecture at a glance:

```
Browser view (React + Vite)
   │  blc-plugin-sdk/browser  →  connect / commands.invoke
   ▼
Backend plugin process (Node ESM): definePlugin registers commands; secrets go to the system credential store
   ▼
Official WeChat API (api.weixin.qq.com, optional HTTP(S) proxy)
```

## Credentials and data safety

- AppSecret is written only to the host's system credential store (user-bound DPAPI on Windows); `account.json` holds only the AppID, proxy URL and verification time — never the secret;
- WeChat error messages are redacted before display; the proxy must be HTTP(S) without embedded credentials and redirects are disabled;
- Tests run entirely against a local mock WeChat server and never touch real accounts.

## Known limitations

- Scheduling requires WeChat publishing permission. Due plans are picked up when the app runs again, and WeChat controls the time the article goes live.
- Cover and body image uploads follow WeChat's size, format and rate limits;
- Body materials reference the material library's image address: if the material is later deleted in the WeChat console, the article shows a broken image and the plugin cannot tell. A material is a block placed before or after a paragraph; it cannot go in the middle of a sentence.
- View copy currently defaults to Chinese (English resources are included); build targets are ES2022 / Chromium 109 / Safari 16.4, tested on Windows amd64.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md).

The [blc-plugin-sdk](https://github.com/biglazycat-writer/blc-plugin-sdk) package is MIT. Licensing for the rest of this repository is pending the maintainer's decision — do not assume the whole project is open source.

## Choosing feature locations

Open plugin details in BigLazyCat Writer to choose where each declared feature appears. This plugin defines its features and supported locations in `contributes.features`; users choose among those locations. See the SDK [feature reference](https://github.com/biglazycat-writer/blc-plugin-sdk/blob/main/FEATURES.md) for the declaration format.
