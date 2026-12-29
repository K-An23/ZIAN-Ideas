"""Optional, offline E5 scoring worker. JSON via stdin/stdout, no note files or network."""
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


def encode(texts, tokenizer, session):
    batches = []
    for start in range(0, len(texts), 12):
        tokens = tokenizer.encode_batch(texts[start:start + 12])
        ids = np.asarray([t.ids for t in tokens], dtype=np.int64)
        mask = np.asarray([t.attention_mask for t in tokens], dtype=np.int64)
        inputs = {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)}
        hidden = session.run(None, inputs)[0]
        pooled = (hidden * mask[:, :, None]).sum(axis=1)
        batches.append(pooled / np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-9))
    return np.concatenate(batches)


def scores(request, directory):
    tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=160)
    tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    session = ort.InferenceSession(str(directory / "model_quantized.onnx"), options,
                                   providers=["CPUExecutionProvider"])
    queries = encode(["query: " + t for t in request["queries"]], tokenizer, session)
    docs = encode(["passage: " + t for t in request["docs"]], tokenizer, session)
    return (docs @ queries.T).round(5).tolist()


if __name__ == "__main__":
    data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    print(json.dumps(scores(data, Path(sys.argv[1])), allow_nan=False))
