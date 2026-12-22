#!/usr/bin/env python3
"""STEP → 3D 보기 화면용 GLB 변환 (부품 이름 유지).

    pip install cascadio
    python3 tools/step2glb.py 조립품.STEP ab300-laser.glb

결과 GLB 는 설계 자료이므로 저장소에 커밋하지 말고 Supabase 비공개 저장공간에만 올립니다 (3d/README.md).
"""
import json
import re
import struct
import sys

import cascadio


def decode(s):
    """STEP 문자열의 \\X2\\....\\X0\\ (유니코드) 표기를 풀어 줌."""
    s = re.sub(r"\\X2\\([0-9A-Fa-f]+)\\X0\\",
               lambda m: bytes.fromhex(m[1]).decode("utf-16-be", "replace"), s)
    return s.replace("''", "'")


def part_names(step_path):
    """조립 배치 번호(NAUO1 …) → 부품 이름."""
    raw = open(step_path, "rb").read()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("cp949", "replace")
    ents = {m[1]: (m[2], m[3]) for m in re.finditer(r"#(\d+)\s*=\s*([A-Z0-9_]+)\s*\((.*?)\)\s*;", text, re.S)}
    refs = lambda args: re.findall(r"#(\d+)", args)
    names = {}
    for kind, args in ents.values():
        if kind != "NEXT_ASSEMBLY_USAGE_OCCURRENCE":
            continue
        occ = re.match(r"\s*'((?:[^']|'')*)'", args)[1]
        child = refs(args)[-1]                       # PRODUCT_DEFINITION
        formation = refs(ents[child][1])[0]          # PRODUCT_DEFINITION_FORMATION…
        product = refs(ents[formation][1])[0]        # PRODUCT
        names[occ] = decode(re.match(r"\s*'((?:[^']|'')*)'", ents[product][1])[1])
    return names


def rename(glb_path, names):
    b = open(glb_path, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20:20 + n])
    for node in j["nodes"]:
        if node.get("name") in names:
            node["name"] = names[node["name"]]
    body = json.dumps(j, ensure_ascii=False, separators=(",", ":")).encode()
    body += b" " * (-len(body) % 4)
    rest = b[20 + n:]
    open(glb_path, "wb").write(
        b[:8] + struct.pack("<I", 20 + len(body) + len(rest)) + struct.pack("<I", len(body)) + b"JSON" + body + rest)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    src, dst = sys.argv[1:]
    if cascadio.step_to_glb(src, dst, 0.1, 0.5):
        sys.exit("변환 실패")
    rename(dst, part_names(src))
    print("완료:", dst)
