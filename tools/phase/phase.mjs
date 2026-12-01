// Phase gate. The ledger is docs/phases.json.
//   node tools/phase/phase.mjs          validate the ledger and list what is open
//   node tools/phase/phase.mjs advance  move to the next phase; refused while anything is open
import fs from "node:fs";
import path from "node:path";

const STATES = new Set(["open", "done", "dropped"]);

/** @returns {{problems: string[], open: {phase: number, id: string, title: string}[]}} */
export function inspect(ledger, exists = () => true) {
  const problems = [];
  const open = [];
  const ids = new Set();
  if (!Array.isArray(ledger.phases) || !Number.isInteger(ledger.current)) return { problems: ["malformed ledger"], open };
  ledger.phases.forEach((p, i) => {
    if (p.id !== i) problems.push(`phase ${p.id} is out of order`);
    if (p.id <= ledger.current && !p.items.length) problems.push(`phase ${p.id} has no items`);
    for (const item of p.items) {
      const at = `${item.id}`;
      if (!item.id || ids.has(item.id)) problems.push(`${at}: missing or duplicate id`);
      ids.add(item.id);
      if (!STATES.has(item.state)) problems.push(`${at}: unknown state ${item.state}`);
      if (item.state === "done" && !item.evidence?.length) problems.push(`${at}: done without evidence`);
      if (item.state === "dropped" && (!item.reason || !item.decision)) problems.push(`${at}: dropped without a reason and the owner's decision`);
      for (const e of item.evidence ?? []) if (/^[\w.-]+(?:\/[\w.-]+)*$/.test(e) && e.includes("/") && !exists(e)) problems.push(`${at}: evidence ${e} does not exist`);
      if (item.state === "open") open.push({ phase: p.id, id: item.id, title: item.title });
      if (item.state === "done" && p.id > ledger.current) problems.push(`${at}: done in a phase that has not started`);
    }
  });
  for (const o of open) if (o.phase < ledger.current) problems.push(`${o.id}: open in phase ${o.phase}, but phase ${ledger.current} has started`);
  return { problems, open };
}

/** @returns {object} the ledger at the next phase; throws when that is not allowed */
export function advance(ledger, exists) {
  const { problems, open } = inspect(ledger, exists);
  const left = open.filter((o) => o.phase <= ledger.current);
  if (problems.length) throw new Error(problems.join("\n"));
  if (left.length) throw new Error(`phase ${ledger.current} still has open items:\n${left.map((o) => `  ${o.id} ${o.title}`).join("\n")}`);
  const next = ledger.phases[ledger.current + 1];
  if (!next) throw new Error("there is no next phase");
  if (!next.items.length) throw new Error(`phase ${next.id} has no items; define them first`);
  return { ...ledger, current: next.id };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  const root = path.resolve(import.meta.dirname, "../..");
  const file = path.join(root, "docs/phases.json");
  const exists = (p) => fs.existsSync(path.join(root, p));
  const ledger = JSON.parse(fs.readFileSync(file, "utf8"));
  if (process.argv[2] === "advance") {
    try {
      const next = advance(ledger, exists);
      fs.writeFileSync(file, JSON.stringify(next, null, 2) + "\n");
      console.log(`phase ${next.current}: ${next.phases[next.current].title}`);
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    }
  } else {
    const { problems, open } = inspect(ledger, exists);
    console.log(`phase ${ledger.current}: ${ledger.phases[ledger.current].title}`);
    for (const o of open.filter((x) => x.phase <= ledger.current)) console.log(`open  ${o.id}  ${o.title}`);
    for (const p of problems) console.error(`problem  ${p}`);
    process.exit(problems.length ? 1 : 0);
  }
}
