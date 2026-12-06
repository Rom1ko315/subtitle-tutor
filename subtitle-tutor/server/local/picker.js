'use strict';
// Native Windows "Open file" dialog shown by the server (the browser never reveals full file paths).
const { execFile } = require('child_process');

const FILTERS = {
  video: 'Видео|*.mp4;*.mkv;*.webm;*.mov;*.avi;*.m4v|Все файлы|*.*',
  subtitles: 'Субтитры|*.srt;*.ass;*.ssa;*.vtt|Все файлы|*.*',
};

function pick(kind = 'video', initialDir = '') {
  if (process.platform !== 'win32') return Promise.reject(new Error('Диалог выбора файла доступен только в Windows'));
  const script = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Filter = '${FILTERS[kind] || FILTERS.video}'
$d.Title = 'Subtitle Tutor'
${initialDir ? `$d.InitialDirectory = '${initialDir.replace(/'/g, "''")}'` : ''}
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }
$owner.Dispose()`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: false, timeout: 10 * 60 * 1000, encoding: 'utf8' }, (err, stdout) => {
      if (err) return reject(new Error('Диалог выбора файла: ' + err.message));
      const p = stdout.replace(/^﻿/, '').trim();
      resolve(p || null);
    });
  });
}

module.exports = { pick };
