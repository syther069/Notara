import { test } from "node:test";
import assert from "node:assert/strict";
import { SUPPORT, supportLinks } from "./support.ts";

test("nothing is shown while there's no contact, or one that wouldn't work", () => {
  assert.deepEqual(supportLinks([]), []);
  for (const contact of ["", " ", "ask us", "help", "@someone", "http://plain.example", "javascript:alert(1)", "help@site.example?bcc=x@y.example"]) assert.deepEqual(supportLinks([contact]), [], contact);
});

test("e-mail and web addresses become links, in the order given, and one that wouldn't work doesn't hide the others", () => {
  assert.deepEqual(supportLinks(["help@site.example", "nonsense", "https://site.example/help/"]), [
    { href: "mailto:help@site.example", text: "help@site.example" },
    { href: "https://site.example/help/", text: "site.example/help" },
  ]);
});

test("the owner's contacts are written as the owner gave them", () => {
  assert.deepEqual(supportLinks(SUPPORT), [
    { href: "mailto:sytherrhere12@gmail.com", text: "sytherrhere12@gmail.com" },
    { href: "https://x.com/Syther069", text: "x.com/Syther069" },
  ]);
});
