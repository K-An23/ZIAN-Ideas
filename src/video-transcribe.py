import argparse
import os
from pathlib import Path

import torch
from funasr import AutoModel
from funasr.utils.postprocess_utils import rich_transcription_postprocess

args = argparse.ArgumentParser()
args.add_argument("--check", action="store_true")
args.add_argument("--models-root", type=Path, default=os.environ.get("ZIAN_ASR_MODELS", "D:/models/modelscope/models"))
args.add_argument("output", nargs="?")
args.add_argument("audio", nargs="*")
options = args.parse_args()
if not options.check and (not options.output or not options.audio):
    args.error("output and at least one audio file are required")

root = options.models_root
model_path = root / "iic--SenseVoiceSmall/snapshots/master"
vad_path = root / "iic--speech_fsmn_vad_zh-cn-16k-common-pytorch/snapshots/master"
if not model_path.is_dir() or not vad_path.is_dir():
    raise SystemExit("缺少本地 SenseVoice 或 FSMN-VAD 模型")
device = os.environ.get("ZIAN_ASR_DEVICE", "auto")
if device == "auto":
    device = "cpu"
    if torch.cuda.is_available() and torch.cuda.mem_get_info()[0] >= 3 * 1024 ** 3:
        device = "cuda:0"
model = AutoModel(
    model=str(model_path), vad_model=str(vad_path),
    vad_kwargs={"max_single_segment_time": 30000},
    device=device, disable_update=True, disable_pbar=True,
)
if options.check:
    raise SystemExit(0)
with open(options.output, "w", encoding="utf-8") as out:
    for audio in options.audio:
        result = model.generate(input=audio, language="auto", use_itn=True, batch_size_s=30)
        for item in result:
            text = rich_transcription_postprocess(item["text"]).strip()
            if text:
                out.write(text + "\n")
        out.flush()
