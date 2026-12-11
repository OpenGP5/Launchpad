/* The SnapTone and user IR read that Valeton's DSP firmware V1.0.6 leaves out.
 *
 * Valeton's control firmware already asks for a SnapTone (USB `12 25 <slot u32>`): it sends its DSP command 0x7004
 * six times, [0x7004][12][slot u32][part u16][6 u16], and expects six frames back in the 0x7000 upload layout,
 * [0x7004][len][part u16][n u16][slot u32][16 bytes][n data bytes], 0xA88 data bytes in all, slot < 0x50; then it
 * answers `12 25` with the slot's header from its own list and the data. V1.0.6's DSP handler for 0x7004 is an empty
 * `bx lr`. This is the handler: Launchpad appends it to the user's own copy of Valeton's DSP part and points the
 * 0x7004 table entry at it. None of Valeton's code is here; it calls two of Valeton's routines by address:
 *   0x7B44 send(payload, length)  a data frame (the payload starts with the command and its length)
 *   0x7B84 status(code)           0x14 ACK, 0x13 NAK
 *
 * Where the data is: the store at DSP flash 0x157000 (read as memory, as the DSP runs from flash). Sectors 0..2 hold
 * the index, copy-on-write: a 16-byte header (u16 0x5AFA = a live page, its page number in byte 11; 0x5AF8 = the
 * copy a change replaced; Valeton's start-up scan, 0x6ECE, maps the live ones, a later sector winning), then entries
 * [0x5A = in use][slot code][data sector u16][4][name 16][kind 16][8 x f32]; slot code < 0x14: user IR n, 0x14 + n:
 * SnapTone n. A SnapTone's data is 0xA88 bytes, a user IR's 0x800, at the start of its sector.
 *
 * Asking: slot 0..79 = SnapTone; 0x80 + n (n < 20) = user IR n, answered as slot 0 (the control side takes only
 * slots < 0x50) with its 0x800 bytes, then its 0x48-byte index entry (name, kind, parameters: the control side's
 * header for slot 0 says nothing about the IR), then 0xFF. A slot with nothing stored comes back as all 0xFF.
 *
 * The reply is built in Valeton's upload buffer (0x200030D8, 0xA88 bytes, used only while a 0x7000 upload is being
 * put together; its fill count is at 0x20001BFC): the DSP's stack has no room for 480 more bytes. While an upload is
 * half done the read is refused (NAK). */
#include <stdint.h>

#define STORE     0x157000u
#define SECTOR    0x1000u
#define ENTRY     0x48u
#define SNAP_LEN  0xA88u
#define IR_LEN    0x800u
#define PART      0x1C4u                                   /* 5 x 0x1C4 + 0x1B4 = 0xA88 */

#define SEND      ((void (*)(const void *, unsigned))0x7B45u)
#define STATUS    ((void (*)(unsigned))0x7B85u)
#define BUF       ((uint8_t *)0x200030D8u)
#define UPLOADING (*(volatile uint16_t *)0x20001BFCu)

static unsigned rd16(const volatile uint8_t *p) { return p[0] | (unsigned)p[1] << 8; }

__attribute__((section(".text.entry"), used))
void valeton_read_slot(const uint8_t *p, unsigned len)
{
    if (len < 12u || UPLOADING) { STATUS(0x13u); return; }
    uint32_t slot = p[4] | (uint32_t)p[5] << 8 | (uint32_t)p[6] << 16 | (uint32_t)p[7] << 24;
    unsigned part = p[8] | (unsigned)p[9] << 8, code, size, reply;
    if (slot < 80u) { code = slot + 0x14u; size = SNAP_LEN; reply = slot; }
    else if (slot >= 0x80u && slot < 0x80u + 20u) { code = slot - 0x80u; size = IR_LEN; reply = 0; }
    else { STATUS(0x13u); return; }
    if (part >= 6u) { STATUS(0x13u); return; }

    const volatile uint8_t *live[3] = { 0, 0, 0 };          /* page -> its live index sector, as Valeton maps them */
    for (unsigned s = 0; s < 3u; s++) {
        const volatile uint8_t *blk = (const volatile uint8_t *)(STORE + s * SECTOR);
        if (rd16(blk) == 0x5AFAu && blk[11] < 3u) live[blk[11]] = blk;
    }
    const volatile uint8_t *hit = 0;                        /* the entry in use for this slot */
    for (unsigned pg = 0; pg < 3u && !hit; pg++) {
        if (!live[pg]) continue;
        for (unsigned o = 0x10u; o + ENTRY <= SECTOR; o += ENTRY) {
            const volatile uint8_t *e = live[pg] + o;
            unsigned sec = rd16(e + 2);
            if (e[0] == 0x5Au && e[1] == code && sec >= 3u && sec < 0x78u) { hit = e; break; }
        }
    }

    unsigned n = part < 5u ? PART : SNAP_LEN - 5u * PART, at = part * PART;
    uint8_t *r = BUF;
    r[0] = 0x04; r[1] = 0x70; r[2] = (uint8_t)(28u + n); r[3] = (uint8_t)((28u + n) >> 8);
    r[4] = (uint8_t)part; r[5] = 0; r[6] = (uint8_t)n; r[7] = (uint8_t)(n >> 8);
    r[8] = (uint8_t)reply; r[9] = r[10] = r[11] = 0;
    for (unsigned i = 0; i < 16u; i++) r[12 + i] = hit ? hit[8 + i] : 0;
    const volatile uint8_t *d = hit ? (const volatile uint8_t *)(STORE + rd16(hit + 2) * SECTOR + at) : 0;
    for (unsigned i = 0; i < n; i++) {
        unsigned k = at + i;
        r[28 + i] = !hit ? 0xFFu : k < size ? d[i] : size == IR_LEN && k < IR_LEN + ENTRY ? hit[k - IR_LEN] : 0xFFu;
    }
    SEND(r, 28u + n);
}

/* A fix for Valeton's V1.0.6 store, called (bl) from its write routine 0x6FEC at 0x717E in place of
 * `ldrh.w r5, [sp, #2]`. There, a slot's old index entry (at sp) is being replaced by a new one whose data went into
 * sector r4, and r5 becomes the sector to free once the new index page is written. Valeton takes the old entry's sector
 * even when the entry was deleted (byte 0 = 0x00: the delete, 0x6CA8, freed it already and keeps the number), so a
 * sector that another SnapTone or IR has been given since is freed again and the next upload overwrites it. Here a
 * deleted entry frees nothing: r5 = r4, which 0x6FEC frees and then marks used again, so it stays used. r0 is free at
 * that point (the next instruction loads it); lr was saved by 0x6FEC on entry. */
__attribute__((naked, used, section(".text.free_fix"))) void valeton_free_fix(void) {
  __asm__ volatile(
    "ldrb.w r0, [sp]\n"
    "cmp r0, #0x5A\n"
    "ite eq\n"
    "ldrheq.w r5, [sp, #2]\n"
    "movne r5, r4\n"
    "bx lr\n");
}
