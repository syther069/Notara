import { test } from "node:test";
import assert from "node:assert/strict";
import { supportLink } from "./support.ts";

test("nothing is shown while there's no contact, or one that wouldn't work", () => {
  for (const contact of ["", " ", "ask us", "help", "http://plain.example", "javascript:alert(1)", "help@site.example?bcc=x@y.example"]) assert.equal(supportLink(contact), null, contact);
});

test("an e-mail address and a web address become links", () => {
  assert.deepEqual(supportLink("help@site.example"), { href: "mailto:help@site.example", text: "help@site.example" });
  assert.deepEqual(supportLink("https://site.example/help/"), { href: "https://site.example/help/", text: "site.example/help" });
});
