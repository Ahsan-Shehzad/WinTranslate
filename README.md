# WinTranslate

WinTranslate is a Windows Electron app for translating text, images, conversations, and presentation captions. It defaults to English → Simplified Chinese and offers a Material Design–inspired interface with light, dark, and system themes.

## Run on Windows

Run **WinTranslate-Setup-1.3.0-x64.exe** from the release folder, then open **WinTranslate** from the Start menu. Uninstall WinTranslate from **Settings → Apps → Installed apps**.

For source development, install Node.js 22 or later and run the following commands.

~~~powershell
npm ci
npm start
~~~

Run **npm run check** for syntax checks, **npm test** for service tests, **npm run package:installer** for the Windows x64 setup, and **npm run package** for the portable executable. Both builds are unsigned.

## Translation engines & Google account sign-in

- **Antigravity ACP · Gemini (Default)**: Connects to your local Antigravity CLI (`agy acp`) using your Google account for free, high-quality Gemini translations (Gemini 3.8 Flash or Gemini 4 Hydrogen) across text, images, screen snips, conversations, and live captions. Use **Settings → Antigravity account** if you need to sign in or reconnect your Google account.
- **Google Translate · Online**: Uses Google Translate's web `batchexecute` RPC (`MkEWBc`) with `translate_a/single` fallback and supports optional **Sign in with Google** inside WinTranslate (**Settings → Google account**) so translation requests and Google web tools share your authenticated Google session.

## Workflows

- **Translate** automatically translates text as you type. Select Translate or press Ctrl + Enter to add the current translation to History. Star the result to keep it in Saved phrases. The editor supports dictation, handwriting, clipboard paste, listening, and swapping languages. Both engines show Chinese romanization and dictionary/alternative suggestions when available.
- **Images and camera** use Antigravity ACP Vision (in Antigravity ACP mode) to read and translate text in a single pass—including tiny UI text and dark-mode screenshots—or Windows Media OCR with automatic upscaling and Tesseract fallback (in Google Translate mode), displaying original and translated text side by side with a **Listen** button to speak the translation aloud. Paste or upload an image, capture a camera frame, or turn on Live scan. The PNG export includes the source image and a translation panel. Google image tools open the separate image translator in your browser.
- **Documents and websites** open Google's online web tools with the selected languages. Upload DOCX, PDF, PPTX, or XLSX in the browser to download a translated document.
- **Conversation** lets each person select their microphone button or type a message. Auto English / Chinese listens continuously and routes completed phrases by language. Read translations aloud briefly pauses automatic listening during playback. Save transcript stores the session locally and opens a text export dialog.
- **Screen snip** starts from the toolbar or Ctrl + Alt + S. Drag over text and release. WinTranslate renders a translated copy of the screenshot over the same area of the desktop. The floating toolbar toggles the original image, listens to the translated text aloud, copies text or the image, and saves a PNG. Press Esc or use the close button to dismiss it. The snip source defaults to English and Chinese detection.
- **Live captions** streams microphone audio in real time (with live interim updates and fast **Realtime** translation by default, or **Match main engine** for Antigravity ACP) and updates the overlay continuously as you speak. Select the monitor that will show the slideshow, set position and size, then select Start captions. Stopping captions immediately stops the microphone and closes the overlay (you can also click the × button on the overlay or press Ctrl + Alt + L). Display sharing can include the overlay, while sharing the PowerPoint window alone usually excludes it.
- **Clipboard translation** uses Ctrl + Alt + T to translate copied text from another application.

## Speech, OCR, and storage

- **OCR** uses Windows built-in Media OCR (`Windows.Media.Ocr`, the same engine as Windows Snipping Tool) with automatic 2×–3× image upscaling for small text, falling back to upscaled Tesseract.js (`eng`, `chi_sim`, `chi_tra` bundled; additional OCR languages download on demand). In Antigravity ACP mode, Images, Camera, and Screen Snip also leverage Gemini Vision for small-font and dark-mode accuracy.
- **Speech recognition** runs locally with Whisper (`Xenova/whisper-base`) after the first download.
- **Handwriting** uses Google Input Tools.
- **Read-aloud** uses natural neural voices (via Google's neural `jQ1olc` TTS / `translate_tts`, or installed natural system voices) by default, with an option in Settings to prefer local Windows voices.
- Phrases, settings, transcripts, and cached speech/OCR models are stored in the local Electron profile.
