use std::process::ExitCode;

const USAGE: &str = "usage:
  liftlab list <object-file>
  liftlab lift <object-file> <function>...   (C on stdout; callees are lifted too)";

fn run() -> Result<String, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (command, path, rest) = match args.as_slice() {
        [c, p, rest @ ..] => (c.as_str(), p, rest),
        _ => return Err(USAGE.into()),
    };
    let bytes = std::fs::read(path).map_err(|e| format!("{path}: {e}"))?;
    let module = liftlab::Module::parse(&bytes).map_err(|e| e.to_string())?;
    match command {
        "list" => Ok(module.function_names().map(|n| format!("{n}\n")).collect()),
        "lift" if !rest.is_empty() => {
            let lifted = module.lift_all(rest.iter().map(String::as_str)).map_err(|e| e.to_string())?;
            Ok(liftlab::emit_module(&lifted))
        }
        _ => Err(USAGE.into()),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(s) => {
            print!("{s}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
