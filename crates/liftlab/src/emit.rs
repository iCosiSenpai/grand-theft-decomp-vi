//! C emission for single instructions. Returns a reason when it must refuse.

use std::collections::BTreeSet;

use iced_x86::{Code, ConditionCode, Instruction, Mnemonic, OpKind, Register};

use crate::{Module, SymRef};

pub(crate) struct Ctx<'a> {
    pub module: &'a Module,
    pub section: usize,
    pub entry: u64,
    pub data_refs: &'a mut BTreeSet<String>,
    pub callees: &'a mut BTreeSet<String>,
}

type Out<T = String> = Result<T, String>;

fn gpr(r: Register) -> Out<(usize, u32, bool)> {
    let full = r.full_register();
    if !r.is_gpr() || !full.is_gpr64() {
        return Err(format!("register {r:?} is outside the supported subset"));
    }
    let high = matches!(r, Register::AH | Register::CH | Register::DH | Register::BH);
    Ok((full.number(), r.size() as u32 * 8, high))
}

fn reg_read(r: Register) -> Out {
    let (n, w, high) = gpr(r)?;
    Ok(format!("RD{w}{}({n})", if high { "H" } else { "" }))
}

fn reg_write(r: Register, v: &str) -> Out {
    let (n, w, high) = gpr(r)?;
    Ok(format!("WR{w}{}({n}, {v});", if high { "H" } else { "" }))
}

fn condition(ins: &Instruction) -> Out<&'static str> {
    Ok(match ins.condition_code() {
        ConditionCode::o => "OF",
        ConditionCode::no => "!OF",
        ConditionCode::b => "CF",
        ConditionCode::ae => "!CF",
        ConditionCode::e => "ZF",
        ConditionCode::ne => "!ZF",
        ConditionCode::be => "(CF | ZF)",
        ConditionCode::a => "!(CF | ZF)",
        ConditionCode::s => "SF",
        ConditionCode::ns => "!SF",
        ConditionCode::p => "PF",
        ConditionCode::np => "!PF",
        ConditionCode::l => "(SF != OF)",
        ConditionCode::ge => "(SF == OF)",
        ConditionCode::le => "(ZF | (SF != OF))",
        ConditionCode::g => "!(ZF | (SF != OF))",
        ConditionCode::None => return Err("not a conditional instruction".into()),
    })
}

fn is_setcc(m: Mnemonic) -> bool {
    use Mnemonic::*;
    matches!(
        m,
        Seta | Setae
            | Setb
            | Setbe
            | Sete
            | Setg
            | Setge
            | Setl
            | Setle
            | Setne
            | Setno
            | Setnp
            | Setns
            | Seto
            | Setp
            | Sets
    )
}

fn is_cmovcc(m: Mnemonic) -> bool {
    use Mnemonic::*;
    matches!(
        m,
        Cmova
            | Cmovae
            | Cmovb
            | Cmovbe
            | Cmove
            | Cmovg
            | Cmovge
            | Cmovl
            | Cmovle
            | Cmovne
            | Cmovno
            | Cmovnp
            | Cmovns
            | Cmovo
            | Cmovp
            | Cmovs
    )
}

impl Ctx<'_> {
    /// Resolves a RIP-relative operand. The displacement must be the only relocated field.
    fn rip_ref(&self, ins: &Instruction) -> Out<SymRef> {
        let data = &self.module.sections[&self.section].data[ins.ip() as usize..];
        let mut d = iced_x86::Decoder::with_ip(64, data, ins.ip(), iced_x86::DecoderOptions::NONE);
        let again = d.decode();
        let offs = d.get_constant_offsets(&again);
        if offs.displacement_size() != 4 {
            return Err("expected a 32-bit displacement".into());
        }
        let field = ins.ip() + offs.displacement_offset() as u64;
        if self.module.relocs_in(self.section, ins).iter().any(|r| *r != field) {
            return Err("relocated immediate".into());
        }
        self.module.pc_target(self.section, field, ins.next_ip())
    }

    fn address(&mut self, ins: &Instruction) -> Out {
        if ins.segment_prefix() != Register::None {
            return Err("segment override".into());
        }
        if ins.is_ip_rel_memory_operand() {
            let t = self.rip_ref(ins)?;
            if ins.memory_base() != Register::RIP {
                return Err("32-bit RIP-relative address".into());
            }
            if t.is_code {
                return Err("address of code taken".into());
            }
            self.data_refs.insert(t.name.clone());
            return Ok(format!("((uint64_t)(uintptr_t)lift_data_{} + {}ull)", t.name, t.offset as u64));
        }
        let mut parts = Vec::new();
        for (r, scale) in [(ins.memory_base(), 1), (ins.memory_index(), ins.memory_index_scale())] {
            if r == Register::None {
                continue;
            }
            if !r.is_gpr64() {
                return Err(format!("address uses {r:?}"));
            }
            parts.push(format!("{} * {scale}ull", reg_read(r)?));
        }
        let disp = ins.memory_displacement64();

        if parts.is_empty() {
            return Err("absolute memory address".into());
        }
        parts.push(format!("{disp}ull"));
        Ok(format!("({})", parts.join(" + ")))
    }

    fn relocated(&self, ins: &Instruction) -> bool {
        !self.module.relocs_in(self.section, ins).is_empty()
    }

    fn width(ins: &Instruction, op: u32) -> Out<u32> {
        match ins.op_kind(op) {
            OpKind::Register => Ok(gpr(ins.op_register(op))?.1),
            OpKind::Memory => Ok(ins.memory_size().size() as u32 * 8),
            _ => Err("operand has no width of its own".into()),
        }
    }

    fn read(&mut self, ins: &Instruction, op: u32) -> Out {
        match ins.op_kind(op) {
            OpKind::Register => reg_read(ins.op_register(op)),
            OpKind::Memory => {
                let w = Self::width(ins, op)?;
                if !matches!(w, 8 | 16 | 32 | 64) {
                    return Err(format!("{w}-bit memory operand"));
                }
                Ok(format!("LD{w}({})", self.address(ins)?))
            }
            OpKind::Immediate8
            | OpKind::Immediate16
            | OpKind::Immediate32
            | OpKind::Immediate64
            | OpKind::Immediate8to16
            | OpKind::Immediate8to32
            | OpKind::Immediate8to64
            | OpKind::Immediate32to64 => Ok(format!("{}ull", ins.immediate(op))),
            k => Err(format!("{k:?} operand")),
        }
    }

    fn write(&mut self, ins: &Instruction, op: u32, v: &str) -> Out {
        match ins.op_kind(op) {
            OpKind::Register => reg_write(ins.op_register(op), v),
            OpKind::Memory => {
                let w = Self::width(ins, op)?;
                Ok(format!("ST{w}({}, {v});", self.address(ins)?))
            }
            k => Err(format!("cannot write {k:?}")),
        }
    }

    /// The function a direct call or tail jump goes to, if it leaves this one.
    fn code_target(&self, ins: &Instruction) -> Out<Option<String>> {
        if ins.op0_kind() != OpKind::NearBranch64 {
            return Err("branch does not use 64-bit operand size".into());
        }
        let relocs = self.module.relocs_in(self.section, ins);
        if relocs.is_empty() {
            let to = ins.near_branch_target();
            return Ok(self.module.function_at(self.section, to).map(str::to_owned));
        }
        // Only a rel32 field can be resolved; a relocated rel8 (or anything else) is refused.
        if ins.len() < 5 || relocs != [ins.next_ip() - 4] {
            return Err("relocated branch is not rel32".into());
        }
        let field = ins.next_ip() - 4;
        let t = self.module.pc_target(self.section, field, ins.next_ip())?;
        if t.is_code { Ok(Some(t.name)) } else { Err("branch to data".into()) }
    }
}

pub(crate) fn instruction(mut x: Ctx<'_>, ins: &Instruction) -> Out {
    use Mnemonic as M;
    if ins.has_lock_prefix() {
        return Err("LOCK prefix".into());
    }
    if ins.has_rep_prefix() || ins.has_repne_prefix() {
        return Err("REP prefix".into());
    }
    // Relocations are only understood on RIP-relative operands and direct branches.
    if x.relocated(ins) && !ins.is_ip_rel_memory_operand() && !matches!(ins.mnemonic(), M::Call | M::Jmp) {
        return Err("relocated immediate or displacement".into());
    }

    let m = ins.mnemonic();
    let alu = |x: &mut Ctx<'_>, f: &str, carry: Option<&str>, store: bool| -> Out {
        let w = Ctx::width(ins, 0)?;
        let (a, b) = (x.read(ins, 0)?, x.read(ins, 1)?);
        let call = match carry {
            Some(cin) => format!("{f}(c, {a}, {b}, {cin}, {w})"),
            None => format!("{f}(c, {a}, {b}, {w})"),
        };
        if store {
            Ok(format!("{{ uint64_t r = {call}; {} }}", x.write(ins, 0, "r")?))
        } else {
            Ok(format!("(void){call};"))
        }
    };
    let unary = |x: &mut Ctx<'_>, expr: &dyn Fn(&str, u32) -> String| -> Out {
        let w = Ctx::width(ins, 0)?;
        let a = x.read(ins, 0)?;
        Ok(format!("{{ uint64_t r = {}; {} }}", expr(&a, w), x.write(ins, 0, "r")?))
    };
    let logic = |x: &mut Ctx<'_>, op: &str, store: bool| -> Out {
        let w = Ctx::width(ins, 0)?;
        let (a, b) = (x.read(ins, 0)?, x.read(ins, 1)?);
        let store = if store { x.write(ins, 0, "r")? } else { "(void)r;".into() };
        Ok(format!("{{ uint64_t r = lift_logic(c, {a} {op} {b}, {w}); {store} }}"))
    };

    match m {
        // A NOP ignores its operands, so nothing else would look at a relocation inside it.
        M::Nop | M::Endbr64 if x.relocated(ins) => Err("relocated immediate or displacement".into()),
        M::Nop | M::Endbr64 => Ok(";".into()),
        M::Mov => {
            let v = x.read(ins, 1)?;
            let v = format!("({v})");
            x.write(ins, 0, &v)
        }
        M::Movzx => {
            let v = x.read(ins, 1)?;
            x.write(ins, 0, &v)
        }
        M::Movsx | M::Movsxd => {
            let w = Ctx::width(ins, 1)?;
            let v = format!("lift_sext({}, {w})", x.read(ins, 1)?);
            x.write(ins, 0, &v)
        }
        M::Lea => {
            let ea = x.address(ins)?;
            x.write(ins, 0, &ea)
        }
        M::Add => alu(&mut x, "lift_add", Some("0"), true),
        M::Adc => alu(&mut x, "lift_add", Some("CF"), true),
        M::Sub => alu(&mut x, "lift_sub", Some("0"), true),
        M::Sbb => alu(&mut x, "lift_sub", Some("CF"), true),
        M::Cmp => alu(&mut x, "lift_sub", Some("0"), false),
        M::And => logic(&mut x, "&", true),
        M::Or => logic(&mut x, "|", true),
        M::Xor => logic(&mut x, "^", true),
        M::Test => logic(&mut x, "&", false),
        M::Shl | M::Sal => alu(&mut x, "lift_shl", None, true),
        M::Shr => alu(&mut x, "lift_shr", None, true),
        M::Sar => alu(&mut x, "lift_sar", None, true),
        M::Rol => alu(&mut x, "lift_rol", None, true),
        M::Ror => alu(&mut x, "lift_ror", None, true),
        M::Shld | M::Shrd => {
            let w = Ctx::width(ins, 0)?;
            if w == 16 {
                return Err("16-bit double shift".into());
            }
            let f = if m == M::Shld { "lift_shld" } else { "lift_shrd" };
            let (a, b, n) = (x.read(ins, 0)?, x.read(ins, 1)?, x.read(ins, 2)?);
            Ok(format!("{{ uint64_t r = {f}(c, {a}, {b}, {n}, {w}); {} }}", x.write(ins, 0, "r")?))
        }
        M::Not => unary(&mut x, &|a, _| format!("~{a}")),
        M::Neg => unary(&mut x, &|a, w| format!("lift_neg(c, {a}, {w})")),
        M::Inc => unary(&mut x, &|a, w| format!("lift_inc(c, {a}, {w})")),
        M::Dec => unary(&mut x, &|a, w| format!("lift_dec(c, {a}, {w})")),
        M::Imul if ins.op_count() == 1 => {
            let w = Ctx::width(ins, 0)?;
            Ok(format!("lift_mul1(c, {}, {w}, 1);", x.read(ins, 0)?))
        }
        M::Imul => {
            let w = Ctx::width(ins, 0)?;
            let first = if ins.op_count() == 3 { 1 } else { 0 };
            let (a, b) = (x.read(ins, first)?, x.read(ins, first + 1)?);
            Ok(format!("{{ uint64_t r = lift_imul(c, {a}, {b}, {w}); {} }}", x.write(ins, 0, "r")?))
        }
        M::Mul => {
            let w = Ctx::width(ins, 0)?;
            Ok(format!("lift_mul1(c, {}, {w}, 0);", x.read(ins, 0)?))
        }
        M::Div | M::Idiv => {
            let w = Ctx::width(ins, 0)?;
            if w == 8 {
                return Err("8-bit division".into());
            }
            Ok(format!("lift_div(c, {}, {w}, {});", x.read(ins, 0)?, u8::from(m == M::Idiv)))
        }
        M::Cbw => Ok("WR16(0, lift_sext(RD8(0), 8));".into()),
        M::Cwde => Ok("WR32(0, lift_sext(RD16(0), 16));".into()),
        M::Cdqe => Ok("WR64(0, lift_sext(RD32(0), 32));".into()),
        M::Cwd => Ok("WR16(2, lift_msb(RD16(0), 16) ? ~0ull : 0);".into()),
        M::Cdq => Ok("WR32(2, lift_msb(RD32(0), 32) ? ~0ull : 0);".into()),
        M::Cqo => Ok("WR64(2, lift_msb(RD64(0), 64) ? ~0ull : 0);".into()),
        M::Bswap => {
            let w = Ctx::width(ins, 0)?;
            if w == 16 {
                return Err("16-bit BSWAP is undefined".into());
            }
            unary(&mut x, &|a, w| format!("__builtin_bswap{w}({a})"))
        }
        M::Xchg if ins.op0_kind() == OpKind::Register && ins.op1_kind() == OpKind::Register => {
            let (a, b) = (x.read(ins, 0)?, x.read(ins, 1)?);
            let (wa, wb) = (x.write(ins, 0, "b")?, x.write(ins, 1, "a")?);
            Ok(format!("{{ uint64_t a = {a}, b = {b}; {wa} {wb} }}"))
        }
        M::Push => {
            if ins.stack_pointer_increment() != -8 {
                return Err("push is not 64-bit".into());
            }
            Ok(format!("{{ uint64_t v = {}; lift_push(c, v); }}", x.read(ins, 0)?))
        }
        M::Pop => {
            if ins.stack_pointer_increment() != 8 || ins.op0_kind() != OpKind::Register {
                return Err("only `pop r64` is supported".into());
            }
            Ok(format!("{{ uint64_t v = lift_pop(c); {} }}", x.write(ins, 0, "v")?))
        }
        M::Leave if ins.code() == Code::Leaveq => Ok("c->r[4] = c->r[5]; c->r[5] = lift_pop(c);".into()),
        M::Ret if ins.code() == Code::Retnq => Ok("c->ret_to = lift_pop(c); return;".into()),
        M::Call => match x.code_target(ins)? {
            Some(f) => {
                x.callees.insert(f.clone());
                let site = 0x1000_0000_0000_0000u64 | ins.next_ip();
                Ok(format!("lift_call(c, lifted_{f}, {site}ull);"))
            }
            None => Err("call target is not a known function".into()),
        },
        M::Jmp => match x.code_target(ins)? {
            Some(f) if ins.near_branch_target() != x.entry || x.relocated(ins) => {
                x.callees.insert(f.clone());
                Ok(format!("lifted_{f}(c); return;"))
            }
            _ => Ok(format!("goto L_{:x};", ins.near_branch_target())),
        },
        _ if ins.is_jcc_short_or_near() => {
            Ok(format!("if ({}) goto L_{:x};", condition(ins)?, ins.near_branch_target()))
        }
        _ if is_setcc(m) => x.write(ins, 0, condition(ins)?),
        _ if is_cmovcc(m) => {
            let (a, b) = (x.read(ins, 0)?, x.read(ins, 1)?);
            let v = format!("({} ? b : a)", condition(ins)?);
            let w = x.write(ins, 0, &v)?;
            Ok(format!("{{ uint64_t a = {a}, b = {b}; {w} }}"))
        }
        _ => Err("instruction is outside the supported subset".into()),
    }
}
