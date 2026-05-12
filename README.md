# File Renamer (Local-Only Web App)

A local-only, privacy-first file renaming tool built with **`index.html` + `style.css` + `script.js`**.

## What this app does

- Runs entirely in your browser on your machine.
- Lets you pick a folder or specific files.
- Shows a **before/after preview** before any changes.
- Supports:
  - Prefix/suffix
  - Replace/remove text
  - Spaces to hyphen/underscore
  - Capitalization standardization
  - Special character cleanup
  - Sequential numbering
  - Rename by created/modified date
  - Rename photos by EXIF date when available
- Detects conflicts and warns for invalid names by OS rules.
- Dry-run preview first.
- Optional undo map download (local JSON only, only if user chooses).

## Privacy and safety

- No filenames, file contents, metadata, or rename history are uploaded anywhere.
- No rename history is saved by default.
- Only filenames are changed; file contents are never edited.

## Run locally

1. Open `index.html` in a modern Chromium-based browser.
2. Click **Select Folder** or **Select Files**.
3. Configure rename rules.
4. Click **Preview (Dry Run)**.
5. If the preview looks correct, click **Apply Safe Renames**.

## Notes

- Browser support for direct file rename uses the File System Access API (`FileSystemFileHandle.move`).
- If your browser does not support direct rename, the tool warns and skips applying changes.
