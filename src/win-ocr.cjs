const { spawn } = require('node:child_process');
const readline = require('node:readline');

const psScript = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]

$available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag })
$engines = @{}
foreach ($tag in $available) {
  $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($tag))
  if ($eng) { $engines[$tag] = $eng }
}
[Console]::Out.WriteLine((@{ ready = $true; available = $available } | ConvertTo-Json -Compress))
[Console]::Out.Flush()

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if (-not $line.Trim()) { continue }
  $req = $null
  try {
    $req = $line | ConvertFrom-Json
    $bytes = [Convert]::FromBase64String($req.imageBase64)
    $ms = [System.IO.MemoryStream]::new($bytes)
    $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $rawBmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $bmp = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($rawBmp, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)

    $targets = @()
    if ($req.languages -and $req.languages.Count -gt 0) {
      foreach ($tag in $req.languages) {
        if ($engines.ContainsKey($tag)) { $targets += $tag }
      }
    }
    if ($targets.Count -eq 0) {
      $defaultEng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
      if ($defaultEng) {
        $tag = $defaultEng.RecognizerLanguage.LanguageTag
        $engines[$tag] = $defaultEng
        $targets += $tag
      }
    }

    $results = @()
    foreach ($tag in $targets) {
      $ocrRes = Await ($engines[$tag].RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
      $lines = @()
      foreach ($ocrLine in $ocrRes.Lines) {
        $words = @()
        foreach ($w in $ocrLine.Words) {
          $r = $w.BoundingRect
          $words += @{
            text = $w.Text
            x = [math]::Round($r.X, 2)
            y = [math]::Round($r.Y, 2)
            w = [math]::Round($r.Width, 2)
            h = [math]::Round($r.Height, 2)
          }
        }
        $lines += @{ text = $ocrLine.Text; words = $words }
      }
      $results += @{ language = $tag; lines = $lines }
    }

    $bmp.Dispose(); $rawBmp.Dispose(); $ras.Dispose(); $ms.Dispose()
    [Console]::Out.WriteLine((@{ id = $req.id; results = $results } | ConvertTo-Json -Depth 7 -Compress))
  } catch {
    $idVal = if ($req -and $req.id) { $req.id } else { 0 }
    [Console]::Out.WriteLine((@{ id = $idVal; error = $_.Exception.Message } | ConvertTo-Json -Compress))
  }
  [Console]::Out.Flush()
}
`;

const languagePrefixes = {
  'zh-CN': ['zh-Hans', 'zh-CN'],
  'zh-TW': ['zh-Hant', 'zh-TW', 'zh-HK'],
  yue: ['zh-Hant', 'zh-HK', 'zh-Hans'],
  en: ['en'],
  ja: ['ja'],
  ko: ['ko'],
  fr: ['fr'],
  de: ['de'],
  es: ['es'],
  pt: ['pt'],
  'pt-PT': ['pt-PT', 'pt'],
  ru: ['ru'],
  it: ['it'],
  nl: ['nl'],
  pl: ['pl'],
  tr: ['tr'],
  ar: ['ar'],
  iw: ['he'],
  uk: ['uk'],
  vi: ['vi'],
  th: ['th'],
  id: ['id'],
  ms: ['ms'],
  hi: ['hi'],
  cs: ['cs'],
  da: ['da'],
  fi: ['fi'],
  no: ['nb', 'nn', 'no'],
  sv: ['sv'],
  el: ['el'],
  ro: ['ro'],
  hu: ['hu'],
  bg: ['bg'],
  hr: ['hr'],
  sr: ['sr'],
  sk: ['sk'],
  sl: ['sl']
};

function matchTag(prefixes, available) {
  for (const prefix of prefixes) {
    const found = available.find(tag => tag.toLowerCase().startsWith(prefix.toLowerCase()));
    if (found) return found;
  }
  return null;
}

function selectWinOcrLanguages(source, available) {
  if (!Array.isArray(available) || !available.length) return [];
  if (source && source !== 'auto') {
    const prefixes = languagePrefixes[source] || [source];
    const tag = matchTag(prefixes, available);
    return tag ? [tag] : [];
  }
  const selected = [];
  const en = matchTag(['en'], available);
  const zhSim = matchTag(['zh-Hans', 'zh-CN'], available);
  const zhTra = matchTag(['zh-Hant', 'zh-TW', 'zh-HK'], available);
  if (en) selected.push(en);
  if (zhSim) selected.push(zhSim);
  else if (zhTra) selected.push(zhTra);
  if (!selected.length) selected.push(available[0]);
  return [...new Set(selected)];
}

/**
 * Persistent Windows.Media.Ocr worker (the same built-in engine used by Windows Snipping Tool).
 */
class WindowsOcrClient {
  constructor(spawnProcess = spawn) {
    this.spawnProcess = spawnProcess;
    this.pending = new Map();
    this.nextId = 1;
    this.available = [];
    this.closed = false;
  }

  start() {
    if (process.platform !== 'win32') return Promise.resolve(false);
    if (this.closed) return Promise.reject(new Error('Windows OCR client is closed.'));
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = new Promise((resolve, reject) => {
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      const child = this.spawnProcess(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
      );
      this.child = child;
      const rl = readline.createInterface({ input: child.stdout });
      this.rl = rl;
      let initialized = false;
      const cleanup = reason => {
        if (this.child !== child) return;
        this.child = null;
        this.readyPromise = null;
        this.rl?.close();
        this.rl = null;
        const err = reason instanceof Error ? reason : new Error(reason || 'Windows OCR stopped.');
        if (!initialized) reject(err);
        for (const task of this.pending.values()) task.reject(err);
        this.pending.clear();
      };
      child.once('error', cleanup);
      child.once('exit', code => cleanup(new Error(`Windows OCR exited (${code}).`)));

      rl.on('line', line => {
        if (!line.trim()) return;
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (msg.ready) {
          initialized = true;
          this.available = Array.isArray(msg.available) ? msg.available : [];
          resolve(true);
          return;
        }
        if (msg.id != null && this.pending.has(msg.id)) {
          const task = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(task.timer);
          if (msg.error) task.reject(new Error(msg.error));
          else task.resolve(msg.results || []);
        }
      });
    }).catch(error => {
      this.reset();
      throw error;
    });
    return this.readyPromise;
  }

  reset() {
    this.rl?.close();
    this.rl = null;
    if (this.child && !this.child.killed) this.child.kill();
    this.child = null;
    this.readyPromise = null;
  }

  async recognize(imageBuffer, source = 'auto') {
    if (process.platform !== 'win32') return null;
    await this.start();
    const languages = selectWinOcrLanguages(source, this.available);
    if (!languages.length) return null;
    const id = this.nextId++;
    const imageBase64 = Buffer.from(imageBuffer).toString('base64');
    const results = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error('Windows OCR timed out.'));
      }, 15000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child.stdin.write(JSON.stringify({ id, imageBase64, languages }) + '\n');
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
    return results;
  }

  close() {
    this.closed = true;
    this.reset();
  }
}

module.exports = { WindowsOcrClient, selectWinOcrLanguages };
