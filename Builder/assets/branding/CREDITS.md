# VivienneOS branding: files and credits

| File | What it is | Made with |
|---|---|---|
| `vivienneos-source-5504x3072.png` | Wallpaper art without the wordmark | Generated with Nano Banana Pro from the VivienneOS mascot artwork (Vivi), with Debian 13's default wallpaper as a style reference. No Debian artwork or logo is copied into it |
| `vivienneos.png` | Wallpaper, 5440×3060, with the wordmark (spiral "O"). Also listed in Settings > Appearance > Background | Built by `Studio/make-wallpaper.py` from `Studio/untitled-project-image-002.jpg` (the full-resolution art, 5440×3060, generated with Nano Banana Pro): it redraws the "O" as a spiral at full size. Don't use the AI-edited spiral versions (`-005` to `-013`) directly: they're upscaled from about 1360 px wide and look pixelated |
| `vivi-avatar.png` | `user`'s account picture (blue), 512×512 | Cropped from the source image |
| `vivi-avatar-admin.png` | `admin`'s account picture (red dress, bow), 512×512 | Edited from `vivi-avatar.png` with Nano Banana Pro. Keep a copy here |
| `vivienneos-logo.png` | Login screen logo, transparent | Wordmark in cream `#F3E6C8` |
| `previews/` | Mockups used to choose the logo position | |
| `old/` | Earlier, rejected wallpaper attempts, some built from Debian's `desktop-base` artwork. Not used | |

- **Wordmark font:** Inter Display (SemiBold for "Vivienne", Light for "OS"), by Rasmus Andersson, under the SIL Open Font License 1.1, which allows using it in images and logos.
- **Rebuild the wallpaper:** `python3 add-logo.py vivienneos-source-5504x3072.png` (needs Pillow and the Inter fonts).

## Terminal icon

Ptyxis shows as "Terminal" with the terminal icon from the GNOME Project's [GNOME Terminal](https://gitlab.gnome.org/GNOME/gnome-terminal) app, made by the GNOME design team. It isn't kept in this folder: each build takes it from Debian's `gnome-terminal` package (which is then not installed) and saves it as `vivienneos-terminal.svg`, with that package's copyright file in `/usr/share/doc/vivienneos-terminal-icon/copyright`. Debian lists the package, icons included, as GPL-3+, and GNOME's app icons are generally CC-BY-SA; either way, keep this credit and share any changed version of the icon under the same licence. The app is Ptyxis, and isn't GNOME Terminal, so don't call it that.
