'use strict';

const { spawnSync } = require('node:child_process');
let cachedCipher;
let cachedKey;

function dpapi(action, input) {
  if (process.platform !== 'win32') throw Error('仅 Windows 支持在设置中加密保存密钥，请配置 DEEPSEEK_API_KEY。');
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
    $scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
    $out = [Security.Cryptography.ProtectedData]::${action}($bytes, $null, $scope)
    [Console]::Out.Write([Convert]::ToBase64String($out))
  `;
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !['psmodulepath', 'deepseek_api_key'].includes(key.toLowerCase())));
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input, env, encoding: 'utf8', windowsHide: true, timeout: 12000, maxBuffer: 8192,
  });
  if (result.status !== 0 || !result.stdout?.trim()) throw Error('Windows 密钥加密存储暂不可用。');
  return result.stdout.trim();
}

function protect(key) {
  const cipher = dpapi('Protect', Buffer.from(key, 'utf8').toString('base64'));
  cachedCipher = cipher;
  cachedKey = key;
  return cipher;
}

function resolveKey(cipher) {
  if (cipher && cipher !== cachedCipher) {
    try { cachedKey = Buffer.from(dpapi('Unprotect', cipher), 'base64').toString('utf8'); }
    catch { cachedKey = undefined; }
    cachedCipher = cipher;
  }
  return (cipher && cachedKey) || process.env.DEEPSEEK_API_KEY?.trim() || '';
}

module.exports = { protect, resolveKey };
