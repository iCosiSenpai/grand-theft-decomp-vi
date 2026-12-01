# Hand-written fixtures for instructions clang does not emit from fixtures.c.
# Win64 ABI: rcx, rdx, r8, r9 in; rax out. Original to this project.
.intel_syntax noprefix

.macro FN name
    .def \name
    .scl 2
    .type 32
    .endef
    .globl \name
    .p2align 4
\name:
.endm

.data
.globl fx_asm_data
.p2align 4
fx_asm_data:
    .long 0x11223344, 0x80000001, 0x7F, 0xFFFFFFFF

.text
FN fx_asm_leave
    push rbp
    mov rbp, rsp
    sub rsp, 32
    mov [rbp - 8], rcx
    mov [rbp - 16], rdx
    mov rax, [rbp - 8]
    add rax, [rbp - 16]
    leave
    ret

FN fx_asm_extend
    mov rax, rcx
    cbw
    mov r10, rax
    mov rax, rdx
    cwde
    lea r10, [r10 + 2 * rax]
    mov rax, r8
    cdqe
    xor r10, rax
    movsx r11d, cl
    add r10, r11
    movsx r11w, dl
    add r10, r11
    movzx r11d, r9w
    lea rax, [r10 + 8 * r11 + 5]
    ret

FN fx_asm_signfill
    mov r10, rdx
    mov rax, rcx
    cwd
    mov r11, rdx
    mov rax, r10
    cdq
    rol r11, 7
    add r11, rdx
    mov rax, r8
    cqo
    xor r11, rdx
    mov rax, r11
    ret

FN fx_asm_rotate
    mov rax, rcx
    mov ecx, edx
    ror rax, cl
    rol r8d, cl
    ror r9w, 3
    rol r9b, 1
    adc rax, r8
    xor rax, r9
    ret

FN fx_asm_xchg
    xchg rcx, rdx
    xchg r8d, r9d
    mov rax, rcx
    xchg al, ah
    xchg cl, dl
    sub rax, rdx
    add rax, rcx
    lea rax, [rax + 4 * r8]
    xor rax, r9
    ret

FN fx_asm_parity
    xor eax, eax
    test cl, dl
    setp al
    setnp ah
    cmovp r8, r9
    test cl, cl
    jp 1f
    add rax, 0x1000
1:  test dl, dl
    jnp 2f
    add rax, 0x20000
2:  cmovnp r9, rcx
    add rax, r8
    xor rax, r9
    ret

FN fx_asm_negnot
    neg rcx
    sbb rax, rax
    neg r8b
    seto r10b
    movzx r10d, r10b
    not edx
    add rax, rcx
    lea rax, [rax + 2 * r10]
    xor rax, rdx
    neg r9w
    sbb rax, r9
    ret

FN fx_asm_setall
    sub rsp, 24
    cmp rcx, rdx
    seto byte ptr [rsp]
    setno byte ptr [rsp + 1]
    setb byte ptr [rsp + 2]
    setae byte ptr [rsp + 3]
    sete byte ptr [rsp + 4]
    setne byte ptr [rsp + 5]
    setbe byte ptr [rsp + 6]
    seta byte ptr [rsp + 7]
    sets byte ptr [rsp + 8]
    setns byte ptr [rsp + 9]
    setl byte ptr [rsp + 10]
    setge byte ptr [rsp + 11]
    setle byte ptr [rsp + 12]
    setg byte ptr [rsp + 13]
    mov word ptr [rsp + 14], 0
    mov rax, [rsp]
    shl rax, 1
    add rax, [rsp + 8]
    add rsp, 24
    ret

FN fx_asm_jccall
    xor eax, eax
    mov r10, rdx
    .irp cc, o, no, b, ae, e, ne, be, a, s, ns, l, ge, le, g
    cmp ecx, edx
    j\cc 3f
    add rax, 1
3:  lea rax, [rax + 2 * rax]
    .endr
    mov r11, rax
    .irp cc, o, no, b, ae, e, ne, be, a, s, ns, l, ge, le, g
    cmp r8, r9
    cmov\cc r10, rcx
    mov eax, edx
    cmov\cc eax, r9d
    add r11, r10
    lea r11, [r11 + 2 * rax]
    lea r10, [r10 + r8]
    .endr
    mov rax, r11
    ret

FN fx_asm_highbytes
    mov eax, ecx
    mov ah, dl
    add ah, cl
    movzx r10d, al
    mov ch, al
    sub dh, ch
    movzx eax, ah
    movzx ecx, ch
    movzx edx, dh
    shl rcx, 8
    shl rdx, 16
    or rax, rcx
    or rax, rdx
    add rax, r10
    ret

FN fx_asm_stack
    push rcx
    push rsp
    pop rax
    sub rax, rsp
    push 0x7F
    push -2
    push qword ptr [rsp + 16]
    pop r10
    pop r11
    pop rdx
    pop r8
    add rax, r10
    add rax, r11
    lea rax, [rax + 4 * rdx]
    sub rax, r8
    mov r9, rsp
    push r9
    pop rsp
    add rax, rcx
    ret

FN fx_asm_dshift
    mov rax, rcx
    mov ecx, r9d
    shld rax, rdx, 13
    shrd rdx, r8, cl
    shld r8d, r9d, cl
    shrd r9d, r8d, 7
    add rax, rdx
    add rax, r8
    xor rax, r9
    ret

FN fx_asm_memory
    sub rsp, 24
    mov [rsp], rcx
    mov [rsp + 8], rdx
    add dword ptr [rsp], r8d
    adc dword ptr [rsp + 4], r9d
    sub word ptr [rsp + 8], cx
    inc byte ptr [rsp + 10]
    dec word ptr [rsp + 12]
    neg byte ptr [rsp + 14]
    not byte ptr [rsp + 15]
    shl dword ptr [rsp + 8], 3
    xor qword ptr [rsp], 0x55
    mov rax, [rsp]
    imul rax, qword ptr [rsp + 8], 77
    imul r10d, dword ptr [rsp], -3
    add rax, r10
    xor r11d, r11d
    imul r11w, r9w, 1000
    add rax, r11
    add rsp, 24
    ret

FN fx_asm_muldiv
    mov eax, ecx
    mul dl
    mov r10, rax
    mov eax, r8d
    imul r9b
    rol r10, 16
    add r10, rax
    mov eax, ecx
    mul r8w
    add r10, rax
    add r10w, dx
    mov eax, ecx
    cwd
    or r9w, 0x0100
    and r9w, 0x7FFF
    idiv r9w
    add r10, rax
    rol r10, 11
    xor r10, rdx
    xor edx, edx
    mov eax, ecx
    div r9w
    add r10, rax
    rol r10, 9
    xor r10, rdx
    mov rax, r8
    imul rcx
    lea rax, [rax + r10]
    sub rax, rdx
    ret

FN fx_asm_rip
    mov eax, dword ptr [rip + fx_asm_data]
    cmp byte ptr [rip + fx_asm_data + 8], 0x7F
    sete r10b
    cmp dword ptr [rip + fx_asm_data + 4], 0x80000001
    sete r11b
    test word ptr [rip + fx_asm_data], 0x3344
    setne dl
    movzx r10d, r10b
    movzx r11d, r11b
    movzx edx, dl
    lea rax, [rax + 2 * r10]
    lea rax, [rax + 4 * r11]
    lea rax, [rax + 8 * rdx]
    add rax, rcx
    lea rdx, [rip + fx_asm_data + 4]
    add rax, qword ptr [rdx]
    ret

FN fx_asm_lea
    lea eax, [rcx + 4 * rdx + 7]
    lea r10w, [r8 + r9]
    movzx r10d, r10w
    add rax, r10
    bswap ecx
    bswap rdx
    add rax, rcx
    xor rax, rdx
    nop word ptr [rax + rax]
    xchg ax, ax
    ret

FN fx_asm_selfcall
    and ecx, 7
    je 4f
    sub rsp, 40
    dec ecx
    add rdx, rcx
    call fx_asm_selfcall
    add rsp, 40
    add rax, 3
    ret
4:  mov rax, rdx
    ret

FN fx_asm_tailcall
    add rcx, r9
    xor rdx, r8
    test cl, 1
    jne 5f
    jmp fx_asm_leave
5:  lea rax, [rcx + 3 * 2 + 1]
    sub rax, rdx
    ret
