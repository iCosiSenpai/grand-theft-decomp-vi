//! Lifts a documented subset of 64-bit x86 object code to C.
//!
//! The lifter is meant never to guess. Anything outside the subset (indirect control
//! flow, SIMD, atomics, unresolved data, overlapping code) is an error.
//! Known limits are listed in `experiments/exp-001-x86-64-lift/README.md`.

mod emit;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt::{self, Write as _};

use iced_x86::{Decoder, DecoderOptions, FlowControl, Formatter, Instruction, IntelFormatter, OpKind};
use object::{
    Object, ObjectComdat, ObjectSection, ObjectSymbol, RelocationKind, RelocationTarget, SectionKind,
    SymbolFlags, SymbolKind,
};

#[derive(Debug)]
pub enum LiftError {
    Object(String),
    NoSuchFunction(String),
    Unsupported { function: String, offset: u64, text: String, why: String },
}

impl fmt::Display for LiftError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Object(e) => write!(f, "cannot read object file: {e}"),
            Self::NoSuchFunction(n) => write!(f, "no function named `{n}` in the object file"),
            Self::Unsupported { function, offset, text, why } => {
                write!(f, "{function}+{offset:#x}: `{text}`: {why}")
            }
        }
    }
}
impl std::error::Error for LiftError {}

/// Where a relocated displacement points: a named symbol plus a byte offset.
#[derive(Clone, Debug)]
pub(crate) struct SymRef {
    pub name: String,
    pub offset: i64,
    pub is_code: bool,
}

/// What a relocation refers to, decided once while parsing.
enum Target {
    /// Start of code or data inside this object.
    Section {
        section: usize,
        offset: u64,
        name: String,
    },
    /// A named symbol defined here that the linker cannot rebind to something else.
    Symbol {
        section: usize,
        offset: u64,
        name: String,
        global: bool,
    },
    Refused(String),
}

struct Reloc {
    target: Target,
    addend: i64,
    /// The addend also includes the bytes stored in the field (COFF, ELF REL).
    implicit: bool,
    rel32: bool,
    /// Bytes patched; 8 when the format does not say.
    size: u64,
}

struct Section {
    data: Vec<u8>,
    is_text: bool,
    relocs: BTreeMap<u64, Reloc>,
}

pub struct Module {
    sections: HashMap<usize, Section>,
    /// name -> (section, offset); `None` when several functions share the name.
    functions: BTreeMap<String, Option<(usize, u64)>>,
}

/// One lifted function and the facts a caller may want to check.
pub struct Lifted {
    pub name: String,
    pub instructions: Vec<(u64, String)>,
    pub blocks: usize,
    code: String,
    block_names: Vec<String>,
    data_refs: BTreeSet<String>,
    callees: BTreeSet<String>,
}

/// Names end up in generated C and in assembler labels, so only plain identifiers pass.
fn plain_identifier(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

impl Module {
    pub fn parse(bytes: &[u8]) -> Result<Self, LiftError> {
        let err = |e: object::Error| LiftError::Object(e.to_string());
        let file = object::File::parse(bytes).map_err(err)?;
        if file.architecture() != object::Architecture::X86_64 {
            return Err(LiftError::Object(format!("{:?} is not x86-64", file.architecture())));
        }
        // Symbol values are section offsets only in relocatable objects.
        if file.kind() != object::ObjectKind::Relocatable {
            return Err(LiftError::Object("not a relocatable object (.obj/.o)".into()));
        }
        if !matches!(file.format(), object::BinaryFormat::Coff | object::BinaryFormat::Elf) {
            return Err(LiftError::Object(format!("{:?} objects are not supported", file.format())));
        }
        // COMDAT sections may be discarded in favour of another object's copy.
        let comdat: BTreeSet<usize> = file.comdats().flat_map(|c| c.sections()).map(|s| s.0).collect();
        // The linker calls an IFUNC's resolver and then whatever it returns.
        let ifunc = |sym: &object::Symbol<'_, '_>| matches!(sym.flags(), SymbolFlags::Elf { st_info, .. } if st_info.st_type() == object::elf::STT_GNU_IFUNC);
        let mut sections = HashMap::new();
        for s in file.sections() {
            if s.address() != 0 {
                return Err(LiftError::Object(format!("section {} has a nonzero address", s.index().0)));
            }
            let mut relocs = BTreeMap::new();
            for (off, r) in s.relocations() {
                let target = match r.target() {
                    RelocationTarget::Symbol(i) => {
                        let sym = file.symbol_by_index(i).map_err(err)?;
                        let name = sym.name().map_err(err)?.to_owned();
                        match sym.section_index() {
                            None => Target::Refused(format!(
                                "reference to `{name}`, which is not defined in this object"
                            )),
                            Some(_) if ifunc(&sym) => Target::Refused(format!("`{name}` is an IFUNC")),
                            Some(sec) if comdat.contains(&sec.0) => {
                                Target::Refused(format!("`{name}` is in a COMDAT section"))
                            }
                            Some(_) if sym.is_weak() => {
                                Target::Refused(format!("`{name}` is weak and may be replaced at link time"))
                            }
                            Some(sec) if sym.kind() == SymbolKind::Section => {
                                Target::Section { section: sec.0, offset: sym.address(), name }
                            }
                            Some(sec)
                                if matches!(
                                    sym.kind(),
                                    SymbolKind::Text | SymbolKind::Data | SymbolKind::Label
                                ) =>
                            {
                                Target::Symbol {
                                    section: sec.0,
                                    offset: sym.address(),
                                    name,
                                    global: sym.is_global(),
                                }
                            }
                            Some(_) => Target::Refused(format!("`{name}` is a {:?} symbol", sym.kind())),
                        }
                    }
                    other => Target::Refused(format!("unsupported relocation target {other:?}")),
                };
                let entry = Reloc {
                    target,
                    addend: r.addend(),
                    implicit: r.has_implicit_addend(),
                    size: match u64::from(r.size()) / 8 {
                        0 => 8,
                        n => n,
                    },
                    rel32: r.size() == 32
                        && matches!(r.kind(), RelocationKind::Relative | RelocationKind::PltRelative),
                };
                if relocs.insert(off, entry).is_some() {
                    return Err(LiftError::Object(format!("two relocations at offset {off:#x}")));
                }
            }
            let is_text = s.kind() == SectionKind::Text;
            sections.insert(s.index().0, Section { data: s.data().map_err(err)?.to_vec(), is_text, relocs });
        }
        // A corrupt object can name a section that does not exist.
        let known: BTreeSet<usize> = sections.keys().copied().collect();
        for r in sections.values_mut().flat_map(|s: &mut Section| s.relocs.values_mut()) {
            let missing = match &r.target {
                Target::Section { section, .. } | Target::Symbol { section, .. } => !known.contains(section),
                Target::Refused(_) => false,
            };
            if missing {
                r.target = Target::Refused("symbol in a section that does not exist".into());
            }
        }
        let mut functions: BTreeMap<String, Option<(usize, u64)>> = BTreeMap::new();
        for s in file.symbols().filter(|s| s.is_definition() && s.kind() == SymbolKind::Text && !ifunc(s)) {
            let (Ok(name), Some(sec)) = (s.name(), s.section_index()) else { continue };
            let here = (sec.0, s.address());
            if sections.get(&sec.0).is_some_and(|x: &Section| x.is_text) {
                functions
                    .entry(name.to_owned())
                    .and_modify(|v| *v = v.filter(|old| *old == here))
                    .or_insert(Some(here));
            }
        }
        Ok(Self { sections, functions })
    }

    /// Functions that can be named unambiguously.
    pub fn function_names(&self) -> impl Iterator<Item = &str> {
        self.functions.iter().filter(|(_, v)| v.is_some()).map(|(k, _)| k.as_str())
    }

    fn is_function_start(&self, section: usize, offset: u64) -> bool {
        self.functions.values().any(|v| *v == Some((section, offset)))
    }

    fn function_at(&self, section: usize, offset: u64) -> Option<&str> {
        self.functions.iter().find(|(_, v)| **v == Some((section, offset))).map(|(k, _)| k.as_str())
    }

    /// Offsets of every relocation that patches a byte of the instruction.
    pub(crate) fn relocs_in(&self, section: usize, ins: &Instruction) -> Vec<u64> {
        self.sections[&section]
            .relocs
            .range(ins.ip().saturating_sub(16)..ins.next_ip())
            .filter(|(o, r)| **o + r.size > ins.ip())
            .map(|(o, _)| *o)
            .collect()
    }

    /// Resolves the 32-bit PC-relative field at `field` of an instruction ending at `end`.
    pub(crate) fn pc_target(&self, section: usize, field: u64, end: u64) -> Result<SymRef, String> {
        let sec = &self.sections[&section];
        let bytes: [u8; 4] = sec
            .data
            .get(field as usize..field as usize + 4)
            .and_then(|b| b.try_into().ok())
            .ok_or("displacement outside the section")?;
        let stored = i64::from(i32::from_le_bytes(bytes));
        let code_at = |section: usize, at: u64| {
            self.function_at(section, at).map(|n| SymRef { name: n.to_owned(), offset: 0, is_code: true })
        };
        let Some(r) = sec.relocs.get(&field) else {
            // Already resolved by the assembler: a target in the same section.
            return code_at(section, end.wrapping_add(stored as u64))
                .ok_or_else(|| "PC-relative reference without a relocation".into());
        };
        if !r.rel32 {
            return Err("relocation is not a 32-bit PC-relative one".into());
        }
        // The linker writes `addend + S - field`; the CPU then adds `end`.
        let offset =
            r.addend.wrapping_add(if r.implicit { stored } else { 0 }).wrapping_add((end - field) as i64);
        match &r.target {
            Target::Refused(why) => Err(why.clone()),
            Target::Section { section, offset: base, name } => {
                let at = base.wrapping_add(offset as u64);
                if !self.sections[section].is_text {
                    return Err(format!("reference into the unnamed data of `{name}`"));
                }
                code_at(*section, at).ok_or_else(|| format!("reference into the middle of `{name}`"))
            }
            Target::Symbol { section, offset: base, name, .. } if self.sections[section].is_text => {
                let at = base.wrapping_add(offset as u64);
                code_at(*section, at).ok_or_else(|| format!("reference into the middle of `{name}`"))
            }
            // The lifted C reaches data by linker name, so a local symbol could bind elsewhere.
            Target::Symbol { name, global: false, .. } => Err(format!("`{name}` is local data")),
            Target::Symbol { name, .. } if !plain_identifier(name) => {
                Err(format!("`{name}` is not a plain identifier"))
            }
            Target::Symbol { name, .. } => Ok(SymRef { name: name.clone(), offset, is_code: false }),
        }
    }

    pub fn lift(&self, name: &str) -> Result<Lifted, LiftError> {
        let (section, entry) = match self.functions.get(name) {
            Some(Some(at)) => *at,
            Some(None) => return Err(LiftError::Object(format!("several functions are named `{name}`"))),
            None => return Err(LiftError::NoSuchFunction(name.to_owned())),
        };
        if !plain_identifier(name) {
            return Err(LiftError::Object(format!("`{name}` is not a plain identifier")));
        }
        let data = &self.sections[&section].data;
        let mut formatter = IntelFormatter::new();
        let mut text = |i: &Instruction| {
            let mut s = String::new();
            formatter.format(i, &mut s);
            s
        };
        let fail = |offset: u64, text: String, why: String| LiftError::Unsupported {
            function: name.to_owned(),
            offset: offset.wrapping_sub(entry),
            text,
            why,
        };

        // Recursive-traversal disassembly from the entry point only.
        let mut code: BTreeMap<u64, Instruction> = BTreeMap::new();
        let mut leaders = BTreeSet::from([entry]);
        let mut work = vec![entry];
        while let Some(start) = work.pop() {
            let mut at = start;
            loop {
                if code.contains_key(&at) {
                    break;
                }
                if at < entry {
                    return Err(fail(at, String::new(), "code before the function entry".into()));
                }
                if at != entry && self.is_function_start(section, at) {
                    return Err(fail(
                        at,
                        String::new(),
                        "control falls through into another function".into(),
                    ));
                }
                let Some(rest) = data.get(at as usize..).filter(|r| !r.is_empty()) else {
                    return Err(fail(at, String::new(), "control leaves the section".into()));
                };
                let ins = Decoder::with_ip(64, rest, at, DecoderOptions::NONE).decode();
                if ins.is_invalid() {
                    return Err(fail(at, String::new(), "undecodable instruction".into()));
                }
                code.insert(at, ins);
                // Direct branches: the target, unless a relocation or another function owns it.
                let target = || -> Result<Option<u64>, String> {
                    if ins.op0_kind() != OpKind::NearBranch64 {
                        return Err("branch does not use 64-bit operand size".into());
                    }
                    if !self.relocs_in(section, &ins).is_empty() {
                        return Ok(None);
                    }
                    let t = ins.near_branch_target();
                    Ok((t == entry || !self.is_function_start(section, t)).then_some(t))
                };

                // Vendors disagree on operand-size and other prefixes here, so none are accepted.
                let prefixed = rest[..ins.len()]
                    .iter()
                    .take_while(|b| matches!(**b, 0x26 | 0x2E | 0x36 | 0x3E | 0x64..=0x67 | 0xF0 | 0xF2 | 0xF3 | 0x40..=0x4F))
                    .any(|b| !matches!(*b, 0x40..=0x4F));
                if ins.flow_control() != FlowControl::Next && prefixed {
                    return Err(fail(at, text(&ins), "prefixed control-flow instruction".into()));
                }
                match ins.flow_control() {
                    FlowControl::Next | FlowControl::Call => {}
                    FlowControl::Return => break,
                    FlowControl::UnconditionalBranch => {
                        if let Some(t) = target().map_err(|why| fail(at, text(&ins), why))? {
                            leaders.insert(t);
                            work.push(t);
                        }
                        break;
                    }
                    FlowControl::ConditionalBranch => {
                        let Some(t) = target().map_err(|why| fail(at, text(&ins), why))? else {
                            return Err(fail(
                                at,
                                text(&ins),
                                "conditional branch out of the function".into(),
                            ));
                        };
                        leaders.insert(t);
                        leaders.insert(ins.next_ip());
                        work.push(t);
                    }
                    other => return Err(fail(at, text(&ins), format!("{other:?} is not supported"))),
                }
                at = ins.next_ip();
            }
        }
        let mut prev_end = 0;
        for (&at, ins) in &code {
            if at < prev_end {
                return Err(fail(at, text(ins), "overlaps another instruction".into()));
            }
            prev_end = ins.next_ip();
        }

        let mut out = Lifted {
            name: name.to_owned(),
            instructions: Vec::new(),
            blocks: leaders.len(),
            code: String::new(),
            block_names: Vec::new(),
            data_refs: BTreeSet::new(),
            callees: BTreeSet::new(),
        };
        let w = &mut out.code;
        let _ = writeln!(w, "    goto L_{entry:x};");
        for (&at, ins) in &code {
            if leaders.contains(&at) {
                // `@COV:n@` is replaced by a module-wide index in `emit_module`.
                let _ = writeln!(w, "L_{at:x}: lift_tick(c); LIFT_COV(@COV:{}@);", out.block_names.len());
                out.block_names.push(format!("{name}+{:#x}", at - entry));
            }
            let t = text(ins);
            let ctx = emit::Ctx {
                module: self,
                section,
                entry,
                data_refs: &mut out.data_refs,
                callees: &mut out.callees,
            };
            let c = emit::instruction(ctx, ins).map_err(|why| fail(at, t.clone(), why))?;
            let _ = writeln!(w, "    {c} // {:x}: {t}", at - entry);
            out.instructions.push((at - entry, t));
            let falls = !matches!(ins.flow_control(), FlowControl::Return | FlowControl::UnconditionalBranch);
            if falls && code.range(at + 1..).next().map(|(a, _)| *a) != Some(ins.next_ip()) {
                return Err(fail(at, String::new(), "missing fall-through".into()));
            }
        }
        Ok(out)
    }

    /// Lifts `names` and everything they call into one C translation unit.
    pub fn lift_all<'a>(&self, names: impl IntoIterator<Item = &'a str>) -> Result<Vec<Lifted>, LiftError> {
        let mut todo: Vec<String> = names.into_iter().map(str::to_owned).collect();
        let mut done: BTreeMap<String, Lifted> = BTreeMap::new();
        while let Some(n) = todo.pop() {
            if done.contains_key(&n) {
                continue;
            }
            let l = self.lift(&n)?;
            todo.extend(l.callees.iter().cloned());
            done.insert(n, l);
        }
        Ok(done.into_values().collect())
    }
}

/// Renders lifted functions as a C file that includes `lift_rt.h`.
pub fn emit_module(functions: &[Lifted]) -> String {
    let mut s = String::from("// Generated by liftlab. Do not edit.\n#include \"lift_rt.h\"\n\n");
    let names: Vec<&String> = functions.iter().flat_map(|f| &f.block_names).collect();
    let _ = writeln!(s, "#define LIFT_COV(i) (++lift_cov[i])");
    let _ = writeln!(s, "const unsigned lift_cov_len = {};", names.len());
    let _ = writeln!(s, "uint64_t lift_cov[{}];", names.len().max(1));
    let _ = writeln!(s, "const char *const lift_cov_name[] = {{");
    for n in &names {
        let _ = writeln!(s, "    \"{n}\",");
    }
    s.push_str("    0};\n\n");
    for d in functions.iter().flat_map(|f| &f.data_refs).collect::<BTreeSet<_>>() {
        let _ = writeln!(s, "extern unsigned char lift_data_{d}[] __asm__(\"{d}\");");
    }
    for f in functions {
        let _ = writeln!(s, "void lifted_{}(LiftCpu *c);", f.name);
    }
    let mut base = 0;
    for f in functions {
        let mut body = f.code.clone();
        for i in 0..f.block_names.len() {
            body = body.replace(&format!("@COV:{i}@"), &(base + i).to_string());
        }
        base += f.block_names.len();
        let _ = write!(s, "\nvoid lifted_{}(LiftCpu *c) {{\n{body}}}\n", f.name);
    }
    s
}
