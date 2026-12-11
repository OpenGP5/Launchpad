#!/usr/bin/env python3
"""Runs the 0x7004 handler (read_store.c, built by build.sh) on a Cortex-M4 emulator (unicorn) against a made-up
store at 0x157000, with Valeton's two routines stubbed: asks every part of every slot the way Valeton's control
firmware does and checks the frames put the data back together. No Valeton code is needed.

  python3 tools/valeton-read/test_read_store.py read_store.bin    (build.sh runs it)"""
import struct, sys, os
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_MCLASS, UC_HOOK_CODE
from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_SP, UC_ARM_REG_LR, UC_ARM_REG_PC

HERE = os.path.dirname(os.path.abspath(__file__))
ADDR, STORE, SEND, STATUS, BUF, COUNT = 0x10348, 0x157000, 0x7B44, 0x7B84, 0x200030D8, 0x20001BFC
DONE = 0x9000

def store(items, old=()):
    """items: (code, sector, name, data), in page 1 (sector 1, live 0x5AFA); old: entries in sector 2, an old copy of
    page 1 that a change replaced (0x5AF8). Sector 0: page 0, live, empty."""
    idx = bytearray(b"\xff" * 0x3000)
    for s in range(3):
        idx[s * 0x1000:s * 0x1000 + 16] = struct.pack("<HHHHHBBBBH", 0x5AF8 if s == 2 else 0x5AFA, 0xFFFF, 0x1000, 0x78, 0x1000, 3, 1 if s else 0, 0x64, 0x48, 0)
    def put(blk, k, code, sec, name, live=True):
        o = blk * 0x1000 + 0x10 + k * 0x48
        e = bytearray(0x48); e[0] = 0x5A if live else 0; e[1] = code; e[2:4] = struct.pack("<H", sec)
        e[8:8 + len(name)] = name.encode(); e[24:34] = b"Tone Catch"
        idx[o:o + 0x48] = e
    for k, (code, sec, name, _) in enumerate(items): put(1, k, code, sec, name)
    for k, (code, sec, name, live) in enumerate(old): put(2, k, code, sec, name, live)
    img = bytearray(b"\xff" * 0x78000); img[:0x3000] = idx
    for code, sec, _, data in items: img[sec * 0x1000:sec * 0x1000 + len(data)] = data
    return bytes(img)

def run(patch, img, slot, part, uploading=0, length=12):
    mu = Uc(UC_ARCH_ARM, UC_MODE_THUMB | UC_MODE_MCLASS)
    mu.mem_map(0, 0x200000); mu.mem_map(0x20000000, 0x8000)
    mu.mem_write(ADDR, patch); mu.mem_write(STORE, img)
    for a in (SEND, STATUS, DONE): mu.mem_write(a, b"\x70\x47")          # bx lr
    mu.mem_write(COUNT, struct.pack("<H", uploading))
    req = struct.pack("<HHIHH", 0x7004, 12, slot, part, 6)
    mu.mem_write(0x20007000, req)
    out = []
    def hook(uc, addr, size, _):
        if addr == SEND:
            p, n = uc.reg_read(UC_ARM_REG_R0), uc.reg_read(UC_ARM_REG_R1); out.append(("data", bytes(uc.mem_read(p, n))))
        elif addr == STATUS: out.append(("status", uc.reg_read(UC_ARM_REG_R0)))
    mu.hook_add(UC_HOOK_CODE, hook, begin=SEND, end=STATUS + 2)
    mu.reg_write(UC_ARM_REG_SP, 0x20005C60); mu.reg_write(UC_ARM_REG_LR, DONE | 1)
    mu.reg_write(UC_ARM_REG_R0, 0x20007000); mu.reg_write(UC_ARM_REG_R1, length)
    mu.emu_start(ADDR | 1, DONE, count=200000)
    assert mu.reg_read(UC_ARM_REG_PC) == DONE, "the handler didn't return"
    return out

def read(patch, img, slot):
    """As Valeton's control side: six asks, frames checked and put together (0x42FDC)."""
    data, header = bytearray(), None
    for part in range(6):
        out = run(patch, img, slot, part)
        assert len(out) == 1 and out[0][0] == "data", out
        f = out[0][1]
        cmd, ln, p, n, s = struct.unpack_from("<HHHHI", f)
        assert cmd == 0x7004 and ln == len(f) == 28 + n and p == part and s < 0x50, (cmd, ln, p, n, s)
        header = header or (s, f[12:28])
        data += f[28:]
    assert len(data) == 0xA88
    return header, bytes(data)

def bl(at, to):
    """Thumb-2 BL at `at` to `to` (as mods.js builds it)."""
    off = to - (at + 4); s = (off >> 24) & 1; i1, i2 = (off >> 23) & 1, (off >> 22) & 1
    j1, j2 = (1 - i1) ^ s, (1 - i2) ^ s
    hi = 0xF000 | (s << 10) | ((off >> 12) & 0x3FF); lo = 0xD000 | (j1 << 13) | (j2 << 11) | ((off >> 1) & 0x7FF)
    return struct.pack("<HH", hi, lo)

def free_fix(patch, fix):
    """Valeton's 0x6FEC at 0x717E with its ldrh.w r5, [sp, #2] replaced by a BL to the fix: the old entry at sp,
    the new data sector in r4; r5 = the sector Valeton frees afterwards."""
    from unicorn.arm_const import UC_ARM_REG_R4, UC_ARM_REG_R5
    for e0, want in ((0x5A, 0x0C), (0x00, 0x11), (0x5F, 0x11)):
        mu = Uc(UC_ARCH_ARM, UC_MODE_THUMB | UC_MODE_MCLASS)
        mu.mem_map(0, 0x200000); mu.mem_map(0x20000000, 0x8000)
        mu.mem_write(ADDR, patch); mu.mem_write(0x717E, bl(0x717E, fix) + b"\x48\x22")   # then movs r2, #72
        mu.mem_write(0x20005000, bytes([e0, 0x46]) + struct.pack("<H", 0x0C))
        mu.reg_write(UC_ARM_REG_SP, 0x20005000); mu.reg_write(UC_ARM_REG_R4, 0x11); mu.reg_write(UC_ARM_REG_R5, 0x99)
        mu.emu_start(0x717E | 1, 0x7182, count=100)
        assert mu.reg_read(UC_ARM_REG_PC) == 0x7182 and mu.reg_read(UC_ARM_REG_R5) == want, (e0, hex(mu.reg_read(UC_ARM_REG_R5)))
        assert mu.reg_read(UC_ARM_REG_SP) == 0x20005000
    print(f"free fix: a deleted entry frees nothing (at 0x{fix:X})")

def main():
    patch = open(sys.argv[1], "rb").read()
    snap = lambda seed: b"VTSI" + struct.pack("<I", 0xA88) + bytes((i * 31 + seed * 7) & 0xFF for i in range(0xA80))
    ir = bytes((i * 13 + 1) & 0xFF for i in range(0x800))
    a, b = snap(1), snap(2)
    img = store([(0x14 + 50, 3, "Plexi Crunch", a), (0x14 + 79, 4, "Lead Stack", b), (3, 5, "V30 4x12", ir)],
                old=[(0x14 + 50, 6, "Old Plexi", True), (0x14 + 0, 7, "Gone", True)])
    (s, name), d = read(patch, img, 50)
    assert s == 50 and name.startswith(b"Plexi Crunch") and d == a, "SnapTone 51 (the live page, not the old copy)"
    (s, _), d = read(patch, img, 79)
    assert s == 79 and d == b
    (s, name), d = read(patch, img, 0x80 + 3)
    assert s == 0 and name.startswith(b"V30 4x12") and d[:0x800] == ir and d[0x848:] == b"\xff" * 0x240, "user IR 4"
    assert d[0x800] == 0x5A and d[0x801] == 3 and d[0x808:0x810] == b"V30 4x12", "the IR's index entry after its data"
    (_, name), d = read(patch, img, 0)
    assert d == b"\xff" * 0xA88 and name == bytes(16), "an entry only in the old copy is not read"
    (_, _), d = read(patch, img, 10)
    assert d == b"\xff" * 0xA88, "an empty slot"
    for slot, part, up, ln in ((80, 0, 0, 12), (0x80 + 20, 0, 0, 12), (50, 6, 0, 12), (50, 0, 0x1C4, 12), (50, 0, 0, 8)):
        assert run(patch, img, slot, part, up, ln) == [("status", 0x13)], (slot, part, up, ln)
    # Valeton's update clearing them: page 1 copied to sector 2 with no entries (live), sector 1 marked 0x5AF8
    cl = bytearray(img); cl[0x2000:0x3000] = b"\xff" * 0x1000; cl[0x2000:0x2010] = img[0x1000:0x1010]; cl[0x1000] = 0xF8
    assert read(patch, bytes(cl), 50)[1] == b"\xff" * 0xA88, "cleared: the old copy's entry is not read"
    # two live copies of page 1 (a change cut short): the later sector wins, as in Valeton's start-up scan
    two = bytearray(img); two[0x2000] = 0xFA
    assert read(patch, bytes(two), 50)[0][1].startswith(b"Old Plexi"), "two live copies: the later sector wins"
    # an index sector that isn't one is skipped
    bad = bytearray(img); bad[0x1001] = 0
    assert read(patch, bytes(bad), 50)[1] == b"\xff" * 0xA88
    if len(sys.argv) > 2: free_fix(patch, int(sys.argv[2], 16))
    print(f"read_store: all good ({len(patch)} bytes at 0x{ADDR:X})")

if __name__ == "__main__":
    main()
