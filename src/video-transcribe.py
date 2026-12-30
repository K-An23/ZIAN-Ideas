import os
import sys
from pathlib import Path

import torch
from funasr import AutoModel
from funasr.utils.postprocess_utils import rich_transcription_postprocess

root = Path(os.environ.get("ZIAN_ASR_MODELS", "D:/models/modelscope/models"))
model_path = root / "iic--SenseVoiceSmall/snapshots/master"
vad_path = root / "iic--speech_fsmn_vad_zh-cn-16k-common-pytorch/snapshots/master"
if not model_path.is_dir() or not vad_path.is_dir():
    sys.exit("缺少本地 SenseVoice 或 FSMN-VAD 模型")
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
with open(sys.argv[1], "w", encoding="utf-8") as out:
    for audio in sys.argv[2:]:
        result = model.generate(input=audio, language="auto", use_itn=True, batch_size_s=30)
        for item in result:
            text = rich_transcription_postprocess(item["text"]).strip()
            if text:
                out.write(text + "\n")
        out.flush()
