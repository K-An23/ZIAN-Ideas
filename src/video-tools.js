'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { config } = require('./config');

const exec = promisify(execFile);
const windows = process.platform === 'win32';
const root = path.resolve(process.env.ZIAN_VIDEO_TOOLS_DIR || (windows && fs.existsSync('D:/')
  ? 'D:/ZIAN_Cache/ZIAN-Ideas/video-tools' : path.join(config.dataDir, 'video-tools')));
const envRoot = path.join(root, 'venv');
const managed = path.join(envRoot, windows ? 'Scripts/python.exe' : 'bin/python3');
const installedModels = path.join(root, 'models');
const modelDirs = ['iic--SenseVoiceSmall', 'iic--speech_fsmn_vad_zh-cn-16k-common-pytorch'];
const legacyPython = process.env.ZIAN_LEGACY_PYTHON || '';
const transcriber = path.join(__dirname, 'video-transcribe.py');
let setup = { state: 'idle', detail: '' };
let inspection;
let checkedAt = 0;

async function run(command, args, timeout = 12000, cwd = config.root) {
  const env = { ...process.env, PYTHONUTF8: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1' };
  delete env.DEEPSEEK_API_KEY;
  if (command === 'powershell.exe') {
    // Use Windows PowerShell's own modules even when the desktop was launched from PowerShell 7.
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  }
  return (await exec(command, args, { encoding: 'utf8', windowsHide: true, cwd, timeout, env,
    maxBuffer: 4 * 1024 * 1024 })).stdout.trim();
}

async function works(command, args) {
  try { return await run(command, args); } catch { return ''; }
}

function modelsAt(dir) {
  return Boolean(dir) && modelDirs.every(name => ['config.yaml', 'model.pt']
    .every(file => fs.existsSync(path.join(dir, name, 'snapshots', 'master', file))));
}

async function registeredPython() {
  if (!windows) return '';
  const listing = await works('py', ['-0p']);
  return listing.match(/^\s*-(?:V:)?3\.12(?:-64)?[ \t]+(?:\*[ \t]+)?([A-Za-z]:[^\r\n]+\.exe)\s*$/im)?.[1] || '';
}

async function inspect() {
  const registered = await registeredPython();
  const candidates = [...new Set([process.env.ZIAN_VIDEO_PYTHON, windows && legacyPython, managed,
    registered, windows ? null : 'python3'].filter(Boolean))];
  const runtimes = (await Promise.all(candidates.map(async python => ({
    python,
    modules: await works(python, ['-c', 'import importlib.util as u;print(" ".join(x for x in ("yt_dlp","funasr","torch","torchaudio") if u.find_spec(x)))']),
  })))).map(({ python, modules }) => ({ python, modules: modules.split(' ') }));
  const downloader = runtimes.find(x => x.modules.includes('yt_dlp'))?.python;
  const transcribe = runtimes.find(x => ['funasr', 'torch', 'torchaudio'].every(name => x.modules.includes(name)))?.python;
  const models = [process.env.ZIAN_ASR_MODELS, 'D:/models/modelscope/models', installedModels].find(modelsAt);
  let ffmpeg = process.env.ZIAN_FFMPEG || 'ffmpeg';
  if (!await works(ffmpeg, ['-version'])) {
    const bundled = fs.existsSync(managed) && await works(managed, ['-c', 'import imageio_ffmpeg as f;print(f.get_ffmpeg_exe())']);
    ffmpeg = bundled && await works(bundled, ['-version']) ? bundled : '';
  }
  return { downloader, transcribe, models, ffmpeg };
}

function runtime(fresh = false) {
  if (fresh || !inspection || Date.now() - checkedAt > 60000) {
    checkedAt = Date.now();
    inspection = inspect();
  }
  return inspection;
}

function missing(tools) {
  return [
    !tools.downloader && 'yt-dlp', !tools.ffmpeg && 'FFmpeg',
    !tools.transcribe && 'FunASR / PyTorch', !tools.models && 'SenseVoiceSmall / FSMN-VAD 模型',
  ].filter(Boolean);
}

async function status(fresh = false) {
  const tools = await runtime(fresh);
  const needed = missing(tools);
  return { ...setup, ready: needed.length === 0 && setup.state !== 'failed', missing: needed, directory: root,
    canTranscribe: Boolean(tools.transcribe && tools.models && tools.ffmpeg),
    canExtractAudio: Boolean(tools.ffmpeg),
    canDownload: Boolean(tools.downloader) };
}

async function install(profile) {
  const tools = await runtime(true);
  const stage = detail => { setup = { state: 'installing', detail }; };
  const local = profile === 'local';
  if (local ? !missing(tools).length : tools.downloader && tools.ffmpeg) {
    if (local) {
      stage('验证已有 SenseVoice 模型');
      await run(tools.transcribe, [transcriber, '--check', '--models-root', tools.models], 3 * 60000);
    }
    return;
  }
  if (!windows || process.arch !== 'x64') throw Error('自动安装目前支持 Windows x64，请配置已有本地转写环境。');
  fs.mkdirSync(root, { recursive: true });
  const packages = [];
  if (!tools.downloader) packages.push('yt-dlp');
  if (!tools.ffmpeg) packages.push('imageio-ffmpeg');
  if (local && !tools.transcribe) packages.push('funasr==1.4.15');
  if (local && !tools.models) packages.push('modelscope');
  stage('查找 Python 3.12');
  const checkPython = ['-c', 'import sys,venv;print(sys.version_info[:2] == (3,12))'];
  if (await works(managed, checkPython) !== 'True') {
    let python;
    const localPython = path.join(root, 'python', 'python.exe');
    for (const candidate of [localPython, process.env.ZIAN_VIDEO_PYTHON, legacyPython, await registeredPython()].filter(Boolean)) {
      if (await works(candidate, checkPython) === 'True') { python = candidate; break; }
    }
    if (!python) {
      stage('下载并安装 Python 3.12');
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', path.join(__dirname, 'video-python-install.ps1'), root], 15 * 60000, root);
      python = localPython;
    }
    stage('创建隔离的 Python 环境');
    await run(python, ['-m', 'venv', envRoot], 5 * 60000, root);
  }
  const pip = ['-m', 'pip', 'install', '--isolated', '--no-cache-dir'];
  if (local && !tools.transcribe) {
    stage('安装 CPU 版 PyTorch 和 TorchAudio');
    await run(managed, [...pip, '--index-url', 'https://download.pytorch.org/whl/cpu',
      'torch==2.8.0', 'torchaudio==2.8.0'], 30 * 60000, root);
  }
  stage('安装缺少的视频工具和 Python 包');
  await run(managed, [...pip, '--index-url', 'https://pypi.org/simple', ...packages], 30 * 60000, root);
  if (local && !tools.models) {
    stage('下载 SenseVoiceSmall 和 FSMN-VAD 模型');
    await run(managed, [path.join(__dirname, 'video-models-install.py'), installedModels], 30 * 60000, root);
  }
  stage(local ? '验证 FFmpeg 和模型加载' : '验证音轨工具');
  const ready = await runtime(true);
  if (local) {
    if (missing(ready).length) throw Error('仍缺少：' + missing(ready).join('、'));
    await run(ready.transcribe, [transcriber, '--check', '--models-root', ready.models], 3 * 60000, root);
  } else if (!ready.downloader || !ready.ffmpeg) {
    throw Error('未找到 FFmpeg 或 yt-dlp。');
  }
}

function start(profile = 'local') {
  if (setup.state !== 'installing') {
    setup = { state: 'installing', detail: '检查本机已有依赖' };
    install(profile).then(() => {
      setup = { state: 'done', detail: profile === 'local' ? '本地转写组件已就绪' : '音轨工具已就绪' };
    }, err => {
      const message = String(err.stderr || err.message).trim().split(/\r?\n/).find(line => line.trim());
      setup = { state: 'failed', detail: `${setup.detail}失败：${(message || '未知错误').slice(0, 300)}` };
      checkedAt = 0;
    });
  }
  return setup;
}

module.exports = { runtime, status, start };
