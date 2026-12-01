import test from "node:test";
import assert from "node:assert/strict";
import { advance, inspect } from "./phase.mjs";

const done = (id) => ({ id, title: id, state: "done", evidence: ["cargo test"] });
const open = (id) => ({ id, title: id, state: "open" });
const ledger = (a, b, current = 0) => ({ current, phases: [{ id: 0, title: "a", items: a }, { id: 1, title: "b", items: b }] });

test("a phase with everything closed can be left", () => {
  assert.equal(advance(ledger([done("a")], [open("b")])).current, 1);
});

test("an open item blocks the next phase", () => {
  assert.throws(() => advance(ledger([done("a"), open("c")], [open("b")])), /still has open items[\s\S]*c/);
});

test("closing needs evidence, dropping needs a reason and a decision", () => {
  assert.throws(() => advance(ledger([{ id: "a", state: "done" }], [open("b")])), /without evidence/);
  assert.throws(() => advance(ledger([{ id: "a", state: "dropped", reason: "x" }], [open("b")])), /owner's decision/);
  assert.equal(advance(ledger([{ id: "a", state: "dropped", reason: "x", decision: "owner, 2026-12-01" }], [open("b")])).current, 1);
});

test("a hand-edited ledger cannot jump ahead", () => {
  assert.match(inspect(ledger([open("a")], [open("b")], 1)).problems.join(), /phase 1 has started/);
  assert.match(inspect(ledger([open("a")], [done("b")], 0)).problems.join(), /has not started/);
  assert.match(inspect(ledger([], [open("b")], 1)).problems.join(), /has no items/);
  assert.match(inspect(ledger([done("a")], [open("a")])).problems.join(), /duplicate/);
  assert.match(inspect({}).problems.join(), /malformed/);
});

test("evidence paths must exist and the next phase must be defined", () => {
  const l = ledger([{ ...done("a"), evidence: ["docs/x.md"] }], [open("b")]);
  assert.match(inspect(l, () => false).problems.join(), /does not exist/);
  assert.throws(() => advance(ledger([done("a")], [])), /define them first/);
});
