import test from "node:test";
import assert from "node:assert/strict";
import { render } from "./contributors.mjs";

const user = (login, type = "User") => ({ login, type });

test("people are credited once, with every contribution", () => {
  const md = render(
    [
      { number: 9, user: user("zoe"), pull_request: { merged_at: "2026" } },
      { number: 2, user: user("zoe") },
      { number: 3, user: user("ann"), pull_request: { merged_at: null } },
      { number: 4, user: user("dependabot[bot]", "Bot"), pull_request: { merged_at: "2026" } },
      { number: 5, user: user("boss") },
      { number: 6, user: user("Shy") },
      { number: 7, user: null },
    ],
    { owner: "boss", anonymous: ["shy"] },
  );
  assert.match(md, /\| @zoe \| #9 \| #2 \|/);
  for (const absent of ["ann", "dependabot", "Shy", "@boss |"]) assert.ok(!md.includes(absent), absent);
});

test("an empty list says so", () => assert.match(render([], { owner: "boss" }), /No outside contributions yet/));
