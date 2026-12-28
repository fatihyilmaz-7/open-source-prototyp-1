# MakeAPP

Virtual makeup try-on & shareable makeup bags prototype built with React, Vite, Bootstrap 5, Framer Motion, MediaPipe Tasks Vision, and LZ-String.

## Features

- **Live Virtual Try-On (Demo-Camera)**: Real-time face landmark tracking with 30 makeup products (lipsticks, lip glosses, blushes, eyeshadows) in matte, satin, and glossy finishes, with per-product natural default color intensity and a Demo Studio fallback mode.
- **Makeup Bags & Serverless Link Sharing**: Create custom makeup bags from 30 products and 12 signature bag colors, save them locally in the browser, and share via compressed URL links (`/demo?bag=...`) with animated fly-to-icon reception.
- **Responsive Mobile & Desktop Layouts**: Social-app bottom navigation on mobile (`< 768px`) and top navigation + footer on desktop (`>= 768px`).
- **Auto / Light / Dark Theme**: Automatically follows device appearance and can be overridden in Profile.
- **9 Languages (Default: English)**: English, Türkçe, 한국어, Français, Italiano, Español, 中文, Oʻzbekcha, and 日本語 via `src/i18n/translations.json`.

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
npm run preview
```

## Credits & Licenses

- UI icons in `public/assets/icons/` are sourced from [Flaticon](https://www.flaticon.com/) under the Flaticon Free License.

