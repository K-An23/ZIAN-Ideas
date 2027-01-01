import sys
from pathlib import Path

from modelscope import snapshot_download

root = Path(sys.argv[1])
for name in ("SenseVoiceSmall", "speech_fsmn_vad_zh-cn-16k-common-pytorch"):
    target = root / ("iic--" + name) / "snapshots" / "master"
    if not all((target / file).is_file() for file in ("config.yaml", "model.pt")):
        snapshot_download("iic/" + name, local_dir=str(target))
